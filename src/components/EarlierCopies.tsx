// Settings > Your data > Earlier copies (lib/safety): the copies the phone kept, "Put cookbooks back" from one, and
// "Bring back the plan and list" from a copy taken before joining or leaving a household.
import { motion } from 'motion/react'
import { ArchiveRestore } from 'lucide-react'
import { Spinner } from './AccountSheets'
import { useEffect, useState } from 'react'
import { Sheet } from './Sheet'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { plural } from '../lib/format'
import { listSnapshots, loadSnapshot, planCookbookRestore, type SnapReason, type SnapshotMeta } from '../lib/safety'

const REASONS: Record<SnapReason, string> = {
  daily: 'Daily copy',
  sync: 'Before a change from another device',
  restore: 'Before restoring or resetting',
  reset: 'Before going back to the samples',
  organize: 'Before sorting into cookbooks',
  shared: 'Before saving a cookbook a friend sent',
  accounts: 'Before an account change on this device',
  household: 'Before joining or leaving a household',
}

function when(at: number): string {
  const d = new Date(at)
  const today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days === 0) return `Today, ${time}`
  if (days === 1) return `Yesterday, ${time}`
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
}

export function EarlierCopiesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [list, setList] = useState<SnapshotMeta[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    setList(null)
    void listSnapshots().then((l) => live && setList(l))
    return () => {
      live = false
    }
  }, [open])

  const putBack = async (m: SnapshotMeta) => {
    setBusy(m.id)
    try {
      const snap = await loadSnapshot(m.id)
      if (!snap) throw new Error('gone')
      const plan = planCookbookRestore(useData.getState(), snap)
      const n = Object.keys(plan.recipes).length
      if (!n && !plan.collections.length) {
        buzz('light')
        toast({ text: 'Everything is already in those cookbooks', icon: 'info' })
        return
      }
      const undo = useData.getState().applyCookbookRestore(plan)
      buzz('success')
      onClose()
      const made = plan.collections.length ? ` and brought back ${plural(plan.collections.length, 'cookbook')}` : ''
      toast({ text: `Put ${plural(n, 'recipe')} back in their cookbooks${made}`, icon: 'check', action: { label: 'Undo', run: undo } }, 8000)
    } catch {
      toast({ text: 'That copy couldn’t be read', icon: 'info' })
    } finally {
      setBusy(null)
    }
  }

  const listsBack = async (m: SnapshotMeta) => {
    setBusy(m.id)
    try {
      const snap = await loadSnapshot(m.id)
      if (!snap?.plan || !snap.groceries) throw new Error('gone')
      const st = useData.getState()
      const before = { plan: st.plan, groceries: st.groceries }
      st.replaceLists({ plan: snap.plan, groceries: snap.groceries })
      buzz('success')
      onClose()
      toast(
        {
          text: `Brought back ${plural(snap.plan.length, 'planned meal')} and ${plural(snap.groceries.length, 'list item')}`,
          icon: 'check',
          action: { label: 'Undo', run: () => useData.getState().replaceLists(before) },
        },
        8000,
      )
    } catch {
      toast({ text: 'That copy couldn’t be read', icon: 'info' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Earlier copies">
      <p className="faint plan-sub" style={{ marginTop: 0 }}>
        This phone keeps a copy of your recipes and cookbooks each day, and before big changes. Putting cookbooks back
        returns recipes to the cookbooks they were in then. Nothing is taken out, and you can undo it.
      </p>
      {list === null ? (
        <p className="faint" style={{ padding: '18px 4px' }}>
          <Spinner size={16} /> Looking…
        </p>
      ) : list.length === 0 ? (
        <p className="faint" style={{ padding: '18px 4px' }}>No copies yet. The first one is made today.</p>
      ) : (
        <div className="cb-pick">
          {list.map((m, i) => (
            <motion.div
              key={m.id}
              className="cb-pick-row"
              style={{ cursor: 'default' }}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.04 }}
            >
              <span className="cb-pick-icon" style={{ background: 'var(--violet)' }}>
                <ArchiveRestore size={18} />
              </span>
              <span className="cb-pick-name" style={{ display: 'grid', gap: 2 }}>
                <b>{when(m.at)}</b>
                <span className="faint" style={{ fontSize: 13, fontWeight: 550 }}>
                  {REASONS[m.reason]} · {plural(m.recipes, 'recipe')}, {m.filed} in cookbooks
                  {m.meals != null ? ` · ${plural(m.meals, 'meal')}, ${plural(m.items ?? 0, 'list item')}` : ''}
                </span>
              </span>
              {m.meals != null ? (
                <button type="button" className="btn btn-soft" style={{ minHeight: 38, padding: '0 12px', fontSize: 13.5 }} disabled={!!busy} onClick={() => void listsBack(m)}>
                  {busy === m.id ? <Spinner size={16} /> : 'Bring back plan and list'}
                </button>
              ) : (
                <button type="button" className="btn btn-soft" style={{ minHeight: 38, padding: '0 12px', fontSize: 13.5 }} disabled={!!busy} onClick={() => void putBack(m)}>
                  {busy === m.id ? <Spinner size={16} /> : 'Put cookbooks back'}
                </button>
              )}
            </motion.div>
          ))}
        </div>
      )}
    </Sheet>
  )
}
