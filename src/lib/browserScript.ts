// The recipe browser's page overlay (lib/browserOverlay.js) as text, for the native side to inject. Its own chunk:
// it loads the first time the browser opens.
import overlay from './browserOverlay.js?raw'

export const OVERLAY_SCRIPT: string = overlay
