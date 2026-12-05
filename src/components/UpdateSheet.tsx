import { motion } from 'motion/react'
import { CircleCheck, Download, LoaderCircle, RotateCcw, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-react'
import { Sheet } from './Sheet'
import { allowInstalls, checkForUpdate, closeUpdateSheet, dismissUpdate, startUpdate, useUpdate } from '../lib/updates'
import { buzz } from '../lib/haptics'
import './UpdateSheet.css'

function mb(bytes: number) {
  return (bytes / 1_000_000).toFixed(1)
}

/** "A new version of Igloo Eats": what changed, then download + install in place. Opened from the update toast or Settings. */
export function UpdateSheet() {
  const open = useUpdate((s) => s.sheetOpen)
  const status = useUpdate((s) => s.status)
  const latest = useUpdate((s) => s.latest)
  const installed = useUpdate((s) => s.installed)
  const progress = useUpdate((s) => s.progress)
  const received = useUpdate((s) => s.received)
  const error = useUpdate((s) => s.error)

  const upToDate = status === 'current'
  const title = upToDate ? 'You’re up to date' : status === 'checking' ? 'Checking for updates' : 'A new version of Igloo Eats'

  return (
    <Sheet open={open} onClose={closeUpdateSheet} title={title} className="upd-sheet">
      <div className="upd">
        <div className="upd-hero">
          <span className={`upd-gem ${upToDate ? 'ok' : ''}`}>
            {upToDate ? <CircleCheck size={30} strokeWidth={2.2} /> : <Sparkles size={30} strokeWidth={2.2} />}
          </span>
          <div>
            <p className="kicker">{upToDate ? 'Latest version' : 'Update available'}</p>
            <h3 className="display">{latest ? `Igloo Eats ${latest.versionName}` : 'Igloo Eats'}</h3>
            {installed && <p className="faint upd-have">You have {installed.name}</p>}
          </div>
        </div>

        {latest && latest.notes.length > 0 && !upToDate && (
          <section className="upd-notes">
            <h4>What’s new</h4>
            <ul>
              {latest.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </section>
        )}

        {status === 'permission' && (
          <div className="upd-callout">
            <ShieldCheck size={20} />
            <p>
              Android needs your OK once: on the next screen, turn on <b>Allow from this source</b> for Igloo Eats, then come
              back here and the update carries on.
            </p>
          </div>
        )}

        {status === 'downloading' && (
          <div className="upd-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="upd-bar">
              <motion.div className="upd-fill" animate={{ scaleX: Math.max(0.02, progress) }} transition={{ type: 'tween', duration: 0.15 }} />
            </div>
            <p className="faint">
              Downloading {mb(received)}
              {latest?.size ? ` of ${mb(latest.size)}` : ''} MB
            </p>
          </div>
        )}

        {status === 'installing' && (
          <div className="upd-callout">
            <Download size={20} />
            <p>
              Tap <b>Update</b> on Android’s screen. Igloo Eats restarts on the new version with all your recipes.
            </p>
          </div>
        )}

        {status === 'error' && (
          <div className="upd-callout bad">
            <TriangleAlert size={20} />
            <p>{error}</p>
          </div>
        )}

        <div className="upd-actions">
          {upToDate ? (
            <button type="button" className="btn btn-primary btn-block" onClick={closeUpdateSheet}>
              Done
            </button>
          ) : status === 'checking' ? (
            <button type="button" className="btn btn-primary btn-block" disabled>
              <LoaderCircle size={18} className="upd-spin" /> Checking
            </button>
          ) : status === 'permission' ? (
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.97 }} onClick={() => void allowInstalls()}>
              <ShieldCheck size={18} /> Allow updates from Igloo Eats
            </motion.button>
          ) : status === 'downloading' || status === 'installing' ? (
            <button type="button" className="btn btn-primary btn-block" disabled>
              <LoaderCircle size={18} className="upd-spin" /> {status === 'downloading' ? 'Downloading' : 'Waiting for Android'}
            </button>
          ) : status === 'error' && !latest ? (
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.97 }} onClick={() => void checkForUpdate()}>
              <RotateCcw size={18} /> Try again
            </motion.button>
          ) : (
            <motion.button
              type="button"
              className="btn btn-primary btn-block"
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                buzz('medium')
                void startUpdate()
              }}
            >
              <Download size={18} /> {status === 'error' ? 'Try again' : 'Update now'}
            </motion.button>
          )}
          {!upToDate && status !== 'downloading' && status !== 'installing' && status !== 'checking' && (
            <button type="button" className="btn btn-ghost btn-block" onClick={dismissUpdate}>
              Later
            </button>
          )}
        </div>
      </div>
    </Sheet>
  )
}
