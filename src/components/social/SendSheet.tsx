// "Share" on a recipe: send it to friends in the app (they get the whole recipe, photo included, and a comment
// thread you share), or share it as text to other apps. Signed out, it says how to start.
import { AnimatePresence, motion } from 'motion/react'
import { Send, Share2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Recipe } from '../../types'
import { Sheet } from '../Sheet'
import { Spinner } from '../AccountSheets'
import { buzz } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { toast } from '../../store/toast'
import { friendlyMessage, useAuth } from '../../lib/cloud'
import { LIMITS, listNames, openChat, shortName, social, useSocial } from '../../lib/cloud/social'
import { PeoplePicker, SignInPrompt } from './People'
import './social.css'

export function SendSheet({ open, onClose, recipe, onShareText }: { open: boolean; onClose: () => void; recipe: Recipe; onShareText: () => void }) {
  const status = useAuth((s) => s.status)
  const signedIn = status === 'signedIn'
  useEffect(() => {
    if (open && signedIn) social.warm()
  }, [open, signedIn])
  const other = () => {
    onClose()
    // after the sheet has gone, so the system sheet doesn't open over a closing one
    setTimeout(onShareText, 220)
  }
  return (
    <Sheet open={open} onClose={onClose} title={signedIn ? 'Send to a friend' : 'Share recipe'}>
      {signedIn ? (
        <SendBody recipe={recipe} onDone={onClose} onShareText={other} />
      ) : status === 'loading' ? (
        // a signed-in session resuming at launch
        <div className="so-send-out">
          <p className="so-hint so-connecting">
            <Spinner size={17} /> Connecting to your account…
          </p>
          <OtherApps onClick={other} />
        </div>
      ) : (
        <div className="so-send-out">
          <SignInPrompt onGo={onClose} />
          <OtherApps onClick={other} />
        </div>
      )}
    </Sheet>
  )
}

function OtherApps({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="menu-item so-other" onClick={onClick}>
      <span className="menu-icon">
        <Share2 size={20} />
      </span>
      <span className="so-other-text">
        Share to other apps
        <small>As text, with the ingredients and steps</small>
      </span>
    </button>
  )
}

function SendBody({ recipe, onDone, onShareText }: { recipe: Recipe; onDone: () => void; onShareText: () => void }) {
  const [sel, setSel] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const people = useSocial((s) => s.people)

  const toggle = (uid: string) => setSel((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid]))
  const names = sel.map((u) => shortName(people[u]))
  const label = sel.length === 0 ? 'Choose someone' : sel.length === 1 ? `Send to ${names[0]}` : `Send to ${sel.length} people`

  const send = async () => {
    if (busy || !sel.length) return
    buzz('medium')
    setBusy(true)
    try {
      const r = await social.sendRecipe(recipe, sel, note.trim() || null)
      const ok = [...r.sent, ...r.queued]
      const okNames = ok.map((u) => shortName(useSocial.getState().people[u]))
      if (ok.length) {
        buzz('success')
        const single = ok.length === 1 ? ok[0] : null
        toast(
          {
            text: r.queued.length && !r.sent.length ? `Sending to ${listNames(okNames)} when you’re back online` : `Sent to ${listNames(okNames)}`,
            icon: 'check',
            action: single ? { label: 'Chat', run: () => openChat(single) } : undefined,
          },
          4000,
        )
      }
      if (r.failed.length) {
        buzz('error')
        const who = listNames(r.failed.map((f) => shortName(useSocial.getState().people[f.uid])))
        setTimeout(() => toast({ text: `Couldn’t send to ${who}. ${r.failed[0].message}`, icon: 'info' }, 5000), ok.length ? 1800 : 0)
      }
      if (ok.length) onDone()
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t send it. Try again.', icon: 'info' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="so-send">
      <PeoplePicker selected={sel} onToggle={toggle} />

      <AnimatePresence initial={false}>
        {sel.length > 0 && (
          <motion.div
            className="so-note-wrap"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={spring.settle}
          >
            <textarea
              className="textarea so-note"
              value={note}
              maxLength={LIMITS.note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={`Add a note for ${listNames(names)} (optional)`}
              rows={2}
              aria-label="Note"
            />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="so-send-foot">
        <button type="button" className="btn btn-primary btn-block so-send-btn" disabled={!sel.length || busy} onClick={send}>
          {busy ? <Spinner size={18} /> : <Send size={18} />}
          {busy ? 'Sending…' : label}
        </button>
        <p className="so-fine">They get the whole recipe and its photo, and you can comment on it together. Your private notes stay with you.</p>
      </div>

      <OtherApps onClick={onShareText} />
    </div>
  )
}
