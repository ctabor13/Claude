// Marks <html data-keyboard> while the on-screen keyboard is up, so floating chrome (the tab bar) can get out of the way.
// In the Android app Capacitor shrinks the WebView by the keyboard's height; in Chrome the visual viewport shrinks.
// Either way: an editable element has focus and the viewport is clearly shorter than its tallest height so far.

const THRESHOLD = 120

let tallest = 0
let width = 0

function viewportHeight() {
  return Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight)
}

function editableFocused() {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA') return true
  if (el.tagName !== 'INPUT') return false
  const type = (el as HTMLInputElement).type
  return !['button', 'checkbox', 'radio', 'range', 'file', 'color', 'submit', 'reset', 'image'].includes(type)
}

function update() {
  const h = viewportHeight()
  // A rotation or window resize changes what "full height" means.
  if (window.innerWidth !== width) {
    width = window.innerWidth
    tallest = h
  }
  tallest = Math.max(tallest, h)
  const open = editableFocused() && tallest - h > THRESHOLD
  const root = document.documentElement
  if (open) root.dataset.keyboard = 'open'
  else delete root.dataset.keyboard
}

export function initKeyboardWatch() {
  width = window.innerWidth
  tallest = viewportHeight()
  window.addEventListener('resize', update)
  window.visualViewport?.addEventListener('resize', update)
  document.addEventListener('focusin', update)
  // Focus moves to <body> before the next field gets it: wait a frame before deciding the keyboard closed.
  document.addEventListener('focusout', () => requestAnimationFrame(update))
}
