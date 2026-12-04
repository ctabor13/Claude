import { create } from 'zustand'
import { uid } from '../lib/id'

export interface Toast {
  id: string
  text: string
  action?: { label: string; run: () => void }
  icon?: 'check' | 'trash' | 'cart' | 'calendar' | 'info' | 'sparkles'
}

interface ToastState {
  toast: Toast | null
  show(t: Omit<Toast, 'id'>, ms?: number): void
  hide(): void
}

let timer: ReturnType<typeof setTimeout> | null = null

export const useToast = create<ToastState>()((set) => ({
  toast: null,
  show(t, ms = 3200) {
    if (timer) clearTimeout(timer)
    set({ toast: { ...t, id: uid() } })
    timer = setTimeout(() => set({ toast: null }), t.action ? Math.max(ms, 5000) : ms)
  },
  hide() {
    if (timer) clearTimeout(timer)
    set({ toast: null })
  },
}))

export const toast = (t: Omit<Toast, 'id'>, ms?: number) => useToast.getState().show(t, ms)
