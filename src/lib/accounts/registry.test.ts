import { beforeEach, describe, expect, it } from 'vitest'
import {
  accountName, activeAccount, asksWhosCooking, changeRegistry, emptyRegistry, firstName, freeAppName, fromLegacyHint, nextAccount,
  readRegistry, removeAccount, resetRegistryForTests, setActive, slotKey, slotOwner, updateAccount, upsertAccount, useAccounts,
  type Registry,
} from './registry'

const chris = { uid: 'u_chris', app: '[DEFAULT]', email: 'chris@example.com', displayName: 'Chris Tabor', photoURL: null, handle: 'chris' }
const karen = { uid: 'u_karen', app: 'acct-k1', email: 'karen@example.com', displayName: 'Karen', photoURL: null, handle: null }

function two(): Registry {
  let r = upsertAccount(emptyRegistry(), chris, 100)
  r = upsertAccount(r, karen, 200)
  return setActive(r, chris.uid, 300)
}

beforeEach(() => {
  localStorage.clear()
  resetRegistryForTests()
})

describe('the account registry', () => {
  it('keeps each account’s recipes under its own key, and the device’s own under "data"', () => {
    expect(slotKey('u_chris')).toBe('data:u_chris')
    expect(slotKey(null)).toBe('data')
    expect(slotOwner('data:u_chris')).toBe('u_chris')
    expect(slotOwner('data')).toBeNull()
  })

  it('turns the account a device was signed in to before into its first saved account', () => {
    const r = fromLegacyHint({ uid: 'u1', email: 'a@b.c', displayName: 'Ana', photoURL: 'p', handle: 'ana' }, 5)
    expect(r.active).toBe('u1')
    expect(r.legacy).toBe('u1')
    expect(r.accounts).toEqual([{ uid: 'u1', app: '[DEFAULT]', email: 'a@b.c', displayName: 'Ana', photoURL: 'p', handle: 'ana', addedAt: 5, usedAt: 5 }])
    expect(fromLegacyHint(null, 5)).toEqual(emptyRegistry())
  })

  it('reads the legacy note once, from localStorage, and forgets it', () => {
    localStorage.setItem('mise:cloud:user', JSON.stringify({ uid: 'u1', email: 'a@b.c', displayName: 'Ana', photoURL: null, handle: null }))
    const r = readRegistry()
    expect(r.active).toBe('u1')
    expect(r.accounts[0].app).toBe('[DEFAULT]')
    expect(localStorage.getItem('mise:cloud:user')).toBeNull()
    expect(JSON.parse(localStorage.getItem('mise:accounts')!).active).toBe('u1')
    // a fresh launch reads the saved registry
    resetRegistryForTests()
    expect(readRegistry().accounts.map((a) => a.uid)).toEqual(['u1'])
  })

  it('adds accounts in order and updates what it knows without moving them', () => {
    let r = two()
    expect(r.accounts.map((a) => a.uid)).toEqual(['u_chris', 'u_karen'])
    expect(r.accounts[0].addedAt).toBe(100)
    r = upsertAccount(r, { uid: 'u_chris', app: '[DEFAULT]', displayName: 'Chris T.' }, 999)
    expect(r.accounts.map((a) => a.uid)).toEqual(['u_chris', 'u_karen'])
    expect(r.accounts[0]).toMatchObject({ displayName: 'Chris T.', addedAt: 100, email: 'chris@example.com' })
  })

  it('marks a session that ended, and clears the mark once signed in again', () => {
    let r = updateAccount(two(), 'u_karen', { expired: true })
    expect(r.accounts[1].expired).toBe(true)
    r = updateAccount(r, 'u_karen', { expired: false })
    expect('expired' in r.accounts[1]).toBe(false)
    expect(updateAccount(r, 'nobody', { expired: true })).toBe(r)
  })

  it('switching records when each account was last used', () => {
    const r = setActive(two(), 'u_karen', 400)
    expect(r.active).toBe('u_karen')
    expect(r.accounts.find((a) => a.uid === 'u_karen')!.usedAt).toBe(400)
    expect(activeAccount(r)!.uid).toBe('u_karen')
    expect(setActive(r, null, 500).active).toBeNull()
  })

  it('removing the account on screen leaves this device’s own recipes showing', () => {
    const r = removeAccount(two(), 'u_chris')
    expect(r.active).toBeNull()
    expect(r.accounts.map((a) => a.uid)).toEqual(['u_karen'])
    expect(removeAccount(two(), 'u_karen').active).toBe('u_chris')
  })

  it('picks the most recently used other account that can still be opened', () => {
    let r = upsertAccount(two(), { uid: 'u_sam', app: 'acct-s', usedAt: 50 }, 50)
    expect(nextAccount(r, 'u_chris')!.uid).toBe('u_karen')
    r = updateAccount(r, 'u_karen', { expired: true })
    expect(nextAccount(r, 'u_chris')!.uid).toBe('u_sam')
    expect(nextAccount(removeAccount(r, 'u_sam'), 'u_chris')).toBeNull()
  })

  it('gives every new sign-in a Firebase app no saved account uses', () => {
    expect(freeAppName(emptyRegistry(), () => 'x')).toBe('[DEFAULT]')
    let n = 0
    const r = upsertAccount(two(), { uid: 'u3', app: 'acct-a' }, 1)
    expect(freeAppName(r, () => ['k1', 'a', 'b'][n++])).toBe('acct-b')
  })

  it('asks “Who’s cooking?” only when it is on and two or more accounts are here', () => {
    const r = two()
    expect(asksWhosCooking(r)).toBe(false)
    expect(asksWhosCooking({ ...r, whosCooking: true })).toBe(true)
    expect(asksWhosCooking({ ...removeAccount(r, 'u_karen'), whosCooking: true })).toBe(false)
  })

  it('names people by name, else by the start of their email', () => {
    expect(accountName(chris)).toBe('Chris Tabor')
    expect(firstName(chris)).toBe('Chris')
    expect(accountName({ displayName: null, email: 'karen.t@example.com' })).toBe('karen.t')
    expect(accountName(null)).toBe('Someone')
  })

  it('saves every change and tells the UI', () => {
    changeRegistry(() => two())
    expect(useAccounts.getState().accounts).toHaveLength(2)
    changeRegistry((r) => ({ ...r, whosCooking: true }))
    expect(useAccounts.getState().whosCooking).toBe(true)
    expect(JSON.parse(localStorage.getItem('mise:accounts')!).whosCooking).toBe(true)
  })

  it('shows the device’s own recipes when the registry points at an account it doesn’t list', () => {
    localStorage.setItem('mise:accounts', JSON.stringify({ ...two(), active: 'u_gone' }))
    expect(readRegistry().active).toBeNull()
    localStorage.setItem('mise:accounts', '{"v":7}')
    resetRegistryForTests()
    expect(readRegistry()).toEqual(emptyRegistry())
  })
})
