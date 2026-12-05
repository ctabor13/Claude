// Comments on a shared recipe: one thread per recipe, seen by its owner and everyone it was sent to. Shown on the
// recipe page (for recipes I shared or saved from someone) and on a received recipe before it is saved.
import { AnimatePresence, motion } from 'motion/react'
import { ArrowUp, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Recipe } from '../../types'
import { buzz } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { toast } from '../../store/toast'
import { friendlyMessage, useAuth } from '../../lib/cloud'
import {
  LIMITS, cleanComment, displayName, listNames, need, openProfile, shortName, social, threadIdsOf, useSocial, type Comment, type Thread,
} from '../../lib/cloud/social'
import { AvatarStack, PersonAvatar } from './People'
import { ago } from './time'
import './social.css'

/** The comment threads of a recipe in my box, if it has been shared (by me, or with me). */
export function RecipeComments({ recipe }: { recipe: Pick<Recipe, 'id' | 'origin'> }) {
  const me = useAuth((s) => (s.status === 'signedIn' ? (s.user?.uid ?? null) : null))
  const threads = useSocial((s) => s.threads)
  if (!me) return null
  const list = threadIdsOf(recipe, me)
    .map((id) => threads[id])
    .filter((t): t is Thread => !!t)
  return (
    <>
      {list.map((t, i) => (
        <CommentThread key={t.id} thread={t} me={me} heading={list.length > 1 ? (i === 0 ? 'Comments' : 'Comments with the people you sent it to') : 'Comments'} />
      ))}
    </>
  )
}

export function CommentThread({ thread, me, heading = 'Comments' }: { thread: Thread; me: string; heading?: string }) {
  const [comments, setComments] = useState<Comment[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    return social.watchComments(thread.id, (c) => {
      setFailed(false)
      setComments(c)
    }, () => setFailed(true))
  }, [thread.id])
  const blocked = useSocial((s) => s.blocked)
  const people = useSocial((s) => s.people)
  const members = thread.members
  useEffect(() => {
    void need(members)
  }, [members])
  useEffect(() => {
    if (comments) void need(comments.map((c) => c.from))
  }, [comments])

  const shown = useMemo(() => (comments ?? []).filter((c) => !blocked[c.from]), [comments, blocked])
  const others = members.filter((u) => u !== me)
  const audience = others.length ? `Visible to ${listNames(['you', ...others.map((u) => shortName(people[u]))], 3)}` : 'Only you, until you send it to someone'
  // Rows that arrive after the first load animate in; the first batch just appears.
  const [firstIds, setFirstIds] = useState<Set<string> | null>(null)
  if (comments && !firstIds) setFirstIds(new Set(comments.map((c) => c.id)))

  return (
    <section className="d-section so-comments" aria-label={heading}>
      <div className="d-section-head">
        <h2 className="display">{heading}</h2>
        {shown.length > 0 && <span className="faint d-count">{shown.length}</span>}
      </div>
      <p className="so-audience">
        <AvatarStack uids={[me, ...others]} size={24} />
        <span>{audience}</span>
      </p>

      {comments === null ? (
        <p className="so-quiet">{failed ? 'Comments can’t load right now.' : 'Loading comments…'}</p>
      ) : shown.length === 0 ? (
        <p className="so-quiet">No comments yet. Made it? Say how it went, or share a tweak.</p>
      ) : (
        <ul className="so-clist">
          <AnimatePresence initial={false}>
            {shown.map((c) => (
              <CommentRow key={c.id} c={c} me={me} threadId={thread.id} isNew={!firstIds?.has(c.id)} name={c.from === me ? 'You' : displayName(people[c.from])} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      <CommentBox threadId={thread.id} />
    </section>
  )
}

function CommentRow({ c, me, threadId, isNew, name }: { c: Comment; me: string; threadId: string; isNew: boolean; name: string }) {
  const mine = c.from === me
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(false), 3000)
    return () => clearTimeout(t)
  }, [confirm])
  const remove = async () => {
    if (!confirm) {
      buzz('selection')
      setConfirm(true)
      return
    }
    buzz('warning')
    try {
      await social.deleteComment(threadId, c.id)
      toast({ text: 'Comment deleted', icon: 'trash' })
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t delete it.', icon: 'info' })
    }
  }
  return (
    <motion.li
      className={`so-comment ${c.pending ? 'pending' : ''}`}
      layout="position"
      initial={isNew ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginTop: 0, transition: { duration: 0.2 } }}
      transition={spring.settle}
    >
      <button type="button" className="so-comment-who" aria-label={`${name === 'You' ? 'Your' : name + '’s'} profile`} onClick={() => openProfile(c.from)}>
        <PersonAvatar uid={c.from} size={34} />
      </button>
      <div className="so-comment-body">
        <p className="so-comment-head">
          <button type="button" className="so-comment-name" onClick={() => openProfile(c.from)} tabIndex={-1}>
            {name}
          </button>
          <span className="faint">{c.pending ? 'Sending…' : ago(c.at)}</span>
        </p>
        <p className="so-comment-text">{c.text}</p>
      </div>
      {mine && !c.pending && (
        <button type="button" className={`so-cdel ${confirm ? 'on' : ''}`} aria-label={confirm ? 'Tap again to delete' : 'Delete comment'} onClick={remove}>
          <Trash2 size={16} />
          {confirm && <span>Delete</span>}
        </button>
      )}
    </motion.li>
  )
}

function CommentBox({ threadId }: { threadId: string }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = !!cleanComment(text)
  const post = async () => {
    const t = cleanComment(text)
    if (!t || busy) return
    buzz('light')
    setBusy(true)
    setText('')
    try {
      await social.addComment(threadId, t)
    } catch (err) {
      buzz('error')
      setText(t)
      toast({ text: friendlyMessage(err) ?? 'Couldn’t post that. Try again.', icon: 'info' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="so-cbox"
      onSubmit={(e) => {
        e.preventDefault()
        void post()
      }}
    >
      <textarea
        className="so-cinput"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Add a comment…"
        maxLength={LIMITS.comment}
        rows={1}
        aria-label="Add a comment"
      />
      <motion.button
        type="submit"
        className="so-send-round"
        aria-label="Post comment"
        disabled={!ready || busy}
        animate={{ scale: ready ? 1 : 0.86, opacity: ready ? 1 : 0.45 }}
        transition={spring.pop}
      >
        <ArrowUp size={19} strokeWidth={2.6} />
      </motion.button>
    </form>
  )
}
