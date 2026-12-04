import { Sheet } from '../components/Sheet'
import { useNav } from '../store/nav'
export function AddSheet() {
  const open = useNav((s) => s.addOpen)
  const setAddOpen = useNav((s) => s.setAddOpen)
  return (
    <Sheet open={open} onClose={() => setAddOpen(false)} title="Add a recipe">
      <p className="muted">Coming up.</p>
    </Sheet>
  )
}
