// Sharing out of the app from anywhere: text to the system share sheet (or the clipboard), and whether this build can
// also send to friends in the app (then a sheet offers both: components/BatchSheets.tsx).
import { toast } from '../store/toast'
import { useAuth } from './cloud'
import { share } from './platform'

/** Shares text through the system share sheet (or the clipboard), saying so when it was copied. */
export async function shareOut(title: string, text: string, copied = 'Copied to clipboard'): Promise<void> {
  const res = await share({ title, text })
  if (res === 'copied') toast({ text: copied, icon: 'check' })
}

/** Builds with accounts can send to friends (a sheet); without, Share goes straight to other apps. */
export function canSendToFriends(): boolean {
  return useAuth.getState().status !== 'disabled'
}
