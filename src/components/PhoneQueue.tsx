// The web version's list of links handed to the phone (Send to phone, lib/cloud/links): what each is waiting for,
// and a way to paste the text instead or drop it. Shows nothing on the phone, signed out, or with nothing waiting.
import { AnimatePresence, motion } from 'motion/react'
import { AlertCircle, LoaderCircle, Smartphone, TextQuote, X } from 'lucide-react'
import { useMemo } from 'react'
import { forgetLink, pendingLinks, resendLink, sendToPhoneAvailable, useLinks, type QueuedLink } from '../lib/cloud/links'
import { hostname } from '../lib/format'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'
import './PhoneQueue.css'

export function PhoneQueue({ onPasteText }: { onPasteText?: (url: string) => void }) {
  const all = useLinks((s) => s.links)
  const links = useMemo(() => pendingLinks(all), [all])
  if (!sendToPhoneAvailable() || !links.length) return null
  return (
    <section className="pq" aria-label="Links sent to your phone">
      <h3 className="pq-head">
        <Smartphone size={15} strokeWidth={2.4} /> Sent to your phone
      </h3>
      <ul className="pq-list">
        <AnimatePresence initial={false}>
          {links.map((l) => (
            <Row key={l.id} link={l} onPasteText={onPasteText} />
          ))}
        </AnimatePresence>
      </ul>
      <p className="pq-tip faint">Open Igloo Eats on your phone and these import by themselves.</p>
    </section>
  )
}

function Row({ link: l, onPasteText }: { link: QueuedLink; onPasteText?: (url: string) => void }) {
  const host = hostname(l.url) ?? l.url
  const path = useMemo(() => {
    try {
      return decodeURIComponent(new URL(l.url).pathname).replace(/\/$/, '')
    } catch {
      return ''
    }
  }, [l.url])
  const failed = l.status === 'failed'
  const drop = () => {
    buzz('light')
    void forgetLink(l.id).catch(() => toast({ text: 'Couldn’t remove it. Try again in a moment.', icon: 'info' }))
  }
  const paste = () => {
    buzz('light')
    if (onPasteText) onPasteText(l.url)
    else useNav.getState().openTextImport('', l.url)
  }
  return (
    <motion.li
      layout
      className={`pq-row ${l.status}`}
      initial={{ opacity: 0, y: 8, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
      transition={spring.settle}
    >
      <span className="pq-icon" aria-hidden>
        {failed ? <AlertCircle size={17} strokeWidth={2.4} /> : l.status === 'working' ? <LoaderCircle size={17} strokeWidth={2.6} className="pq-spin" /> : <Smartphone size={17} strokeWidth={2.4} />}
      </span>
      <span className="pq-text">
        <b>{host}</b>
        <span className="faint">{failed ? 'Your phone couldn’t read it' : l.status === 'working' ? 'Your phone is reading it…' : path || 'Waiting for your phone'}</span>
      </span>
      {failed ? (
        <>
          <button type="button" className="pq-btn" onClick={paste}>
            <TextQuote size={15} strokeWidth={2.4} /> Paste text
          </button>
          <button type="button" className="pq-x" aria-label={`Send ${host} again`} title="Send again" onClick={() => void resendLink(l.id).catch(() => {})}>
            <Smartphone size={15} strokeWidth={2.4} />
          </button>
        </>
      ) : null}
      <button type="button" className="pq-x" aria-label={`Remove ${host}`} onClick={drop}>
        <X size={15} strokeWidth={2.8} />
      </button>
    </motion.li>
  )
}
