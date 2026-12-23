// The optional YouTube Data API key for the browser version (Settings > Import). Stored on this device, outside
// the synced settings and never in a backup; ../cloud/keys can keep it with the account. The Android app doesn't need one: it reads
// YouTube's own search page.
import { create } from 'zustand'

const KEY = 'mise:youtubeKey'

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export const useYouTubeKey = create<{ key: string }>()(() => ({ key: read() }))

export function setYouTubeKey(value: string) {
  const key = value.trim()
  try {
    if (key) localStorage.setItem(KEY, key)
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode: kept for this session only */
  }
  useYouTubeKey.setState({ key })
}

export function youTubeKey(): string {
  return useYouTubeKey.getState().key
}

/** Google API keys look like "AIza" and 35 more characters. */
export function looksLikeYouTubeKey(k: string): boolean {
  return /^AIza[\w-]{30,}$/.test(k.trim())
}
