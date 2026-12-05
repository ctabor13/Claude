// People hooks for the social UI: a profile by uid (loaded on first use), and looking someone up by @handle.
import { useEffect, useState } from 'react'
import { friendlyMessage, handleProblem, isValidHandle, normalizeHandle, useAuth } from '../../lib/cloud'
import { need, social, useSocial, type Profile } from '../../lib/cloud/social'

/** A person's profile, loaded on first use. undefined while loading, null if there's no such person. */
export function usePerson(uid: string | null | undefined): Profile | null | undefined {
  const p = useSocial((s) => (uid ? s.people[uid] : undefined))
  useEffect(() => {
    if (uid) void need([uid])
  }, [uid])
  return p
}

export type Lookup =
  | { state: 'idle' }
  | { state: 'invalid'; message: string }
  | { state: 'checking'; handle: string }
  | { state: 'found'; person: Profile }
  | { state: 'none'; handle: string }
  | { state: 'self' }
  | { state: 'error'; message: string }

/** Looks up an exact @handle as it's typed (after a short pause). */
export function useLookup(text: string): Lookup {
  const myHandle = useAuth((s) => s.user?.handle ?? null)
  const handle = normalizeHandle(text)
  const [result, setResult] = useState<{ handle: string; lookup: Lookup } | null>(null)
  const valid = isValidHandle(handle)
  useEffect(() => {
    if (!valid || handle === myHandle) return
    let live = true
    const t = setTimeout(() => {
      social
        .findByHandle(handle)
        .then((p) => live && setResult({ handle, lookup: p ? { state: 'found', person: p } : { state: 'none', handle } }))
        .catch((err: unknown) => live && setResult({ handle, lookup: { state: 'error', message: friendlyMessage(err) ?? 'Couldn’t look that up.' } }))
    }, 320)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [handle, valid, myHandle])
  if (!handle) return { state: 'idle' }
  if (!valid) return { state: 'invalid', message: handleProblem(handle) ?? 'That isn’t a handle' }
  if (handle === myHandle) return { state: 'self' }
  if (result?.handle === handle) return result.lookup
  return { state: 'checking', handle }
}

