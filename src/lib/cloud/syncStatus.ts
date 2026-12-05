// Sync status for the UI (main bundle). The engine (./sync, lazy) pushes its snapshot here.
import { create } from 'zustand'
import type { SyncSnapshot } from './sync'

export interface SyncState extends SyncSnapshot {
  /** The answer to the first-sign-in question (phase 'choose'). */
  choose(mode: 'merge' | 'account'): Promise<void>
  /** Try again now after an error. */
  retry(): void
}

/** Wired by the session module while someone is signed in. */
export const syncControls: { choose(mode: 'merge' | 'account'): Promise<void>; retry(): void } = {
  choose: async () => {},
  retry: () => {},
}

export const idleSync: SyncSnapshot = { phase: 'idle', status: 'synced', pending: 0, error: null, lastSyncedAt: null, join: null }

export const useSync = create<SyncState>()(() => ({
  ...idleSync,
  choose: (mode) => syncControls.choose(mode),
  retry: () => syncControls.retry(),
}))
