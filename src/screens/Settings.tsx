import { AnimatePresence, motion, useScroll, useTransform } from 'motion/react'
import {
  ArrowLeft, AtSign, CalendarDays, Check, ChefHat, ChevronRight, Cloud, CloudAlert, CloudCheck, CloudOff, Download,
  Eye, EyeOff, FileJson, GitMerge, Globe, HardDrive, LibraryBig, LoaderCircle, Lock, LogOut, Monitor, Moon, Palette,
  RefreshCw, Replace, RotateCcw, Ruler, Smartphone, Sparkles, Sun, Sunrise, Trash2, TriangleAlert, Upload, Vibrate,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react'
import type { Settings } from '../types'
import { useData, type Data } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { OnDemand, Sheet } from '../components/Sheet'
import {
  backupFileName, collectImages, dataOf, exportBackup, imageRefs, internImages, mergeData, parseBackupFile, type ParsedBackup,
} from '../lib/backup'
import { storageKind } from '../lib/persist'
import { takeSnapshot } from '../lib/safety'
import { EarlierCopiesSheet } from '../components/EarlierCopies'
import { deleteImage } from '../lib/images'
import { isNative, share } from '../lib/platform'
import { buzz, setHapticsEnabled } from '../lib/haptics'
import { usePhoneReducesMotion } from '../lib/motionPref'
import { plural } from '../lib/format'
import { checkForUpdate, installedVersion, openUpdateSheet, useUpdate } from '../lib/updates'
import {
  accountName, addAccount, askRemove, cloudEnabled, friendlyMessage, handleAsked, markHandleAsked, setWhosCooking, signInAgain,
  switchAccount, useAccounts, useAuth, useSync, type SavedAccount,
} from '../lib/cloud'
import { Avatar, HandleSheet, JoinSheet } from '../components/AccountSheets'
import {
  ArchiveRestore, Bell, BellOff, BookHeart, Heart, KeyRound, LogIn, MessageCircle, MessagesSquare, MonitorPlay, Star, UserPlus,
  UserRound, Users, X,
} from 'lucide-react'
import { setKeysInAccount, useAccountKeys } from '../lib/cloud/keys'
import { openProfile, publishSoon, useShowcase } from '../lib/cloud/social'
import { enablePush, openNotificationSettings, setPushPref, usePush } from '../lib/cloud/push'
import { membersLine, openHouseholdSheet, openInvite, useHousehold } from '../lib/cloud/household'
import { shortName, useSocial } from '../lib/cloud/social'
import { House, Mail } from 'lucide-react'
import { looksLikeYouTubeKey, setYouTubeKey, useYouTubeKey } from '../lib/videos/key'
import { Apple, FileSpreadsheet, Flame, LayoutGrid, Minus, Plus, Tag, Target, Utensils } from 'lucide-react'
import { clearPrices, DEFAULT_GOAL, setNutritionPrefs, setPrice, useNutritionPrefs } from '../lib/nutrition'
import { kcal } from '../lib/nutrition/format'
import { dayTotals, eatenCsv, loadEaten, mergeEaten, nutritionCsv, removeEaten, useEaten, useEatenToday, type EatenEntry } from '../lib/nutrition/log'
import { fmtMonthDay, fmtWeekdayLong, fromKey, relativeDay } from '../lib/dates'
import './Settings.css'

const APP_VERSION = '0.1'
const ICON_SRC = `${import.meta.env.BASE_URL}icon-192.png`

// Row icon tints from the holographic palette: violet, mint, gold, rose, cyan.
const TINT = {
  theme: 'var(--violet)',
  motion: 'var(--gold)',
  archive: 'var(--violet)',
  units: 'var(--basil)',
  awake: 'var(--gold)',
  haptics: 'var(--heart)',
  week: '#7fd6ff',
  proxy: '#7fd6ff',
  ai: 'var(--violet)',
  video: 'var(--heart)',
  backup: 'var(--basil)',
  restore: 'var(--violet)',
  reset: 'var(--gold)',
  wipe: 'var(--danger)',
  update: 'var(--violet)',
  account: 'var(--violet)',
  signout: '#7fd6ff',
  off: 'var(--ink-3)',
}

const spring = { type: 'spring', stiffness: 420, damping: 36 } as const

export function SettingsScreen() {
  const [appVersion, setAppVersion] = useState(APP_VERSION)
  useEffect(() => {
    void installedVersion().then((v) => v && setAppVersion(v.name))
  }, [])
  const settings = useData((s) => s.settings)
  const setSettings = useData((s) => s.setSettings)
  const recipeCount = useData((s) => Object.keys(s.recipes).length)
  const cookbookCount = useData((s) => Object.keys(s.collections).length)
  const planCount = useData((s) => s.plan.length)

  const [backend, setBackend] = useState<'idb' | 'local' | 'memory' | null>(null)
  const [usage, setUsage] = useState<number | null>(null)
  const [busy, setBusy] = useState<null | 'backup' | 'restore'>(null)
  const [pending, setPending] = useState<(ParsedBackup & { name: string }) | null>(null)
  const [confirm, setConfirm] = useState<null | 'reset' | 'wipe' | 'signout'>(null)
  const [manual, setManual] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    void storageKind().then((k) => live && setBackend(k))
    const measure = () =>
      navigator.storage
        ?.estimate?.()
        .then((e) => live && setUsage(e.usage ?? null))
        .catch(() => {})
    measure()
    // Saves are debounced: measure again once this change has landed.
    const t = setTimeout(measure, 1500)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [recipeCount])

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, [30, 70], [0, 1])

  const set = (patch: Partial<Settings>) => setSettings(patch)

  // ---- Account ----
  const authStatus = useAuth((s) => s.status)
  const user = useAuth((s) => s.user)
  const profileReady = useAuth((s) => s.profileReady)
  const syncPhase = useSync((s) => s.phase)
  const syncPending = useSync((s) => s.pending)
  const signedIn = authStatus === 'signedIn'
  const [sheet, setSheet] = useState<null | 'handle' | 'join'>(null)
  const otherAccounts = useAccounts((r) => r.accounts.filter((a) => a.uid !== r.active).length)
  const [copies, setCopies] = useState(false)
  const [joinLater, setJoinLater] = useState(false)
  const closeSheet = () => setSheet(null)
  // Right after signing in: pick a @handle (once per account on this device), then, if this phone has its own
  // recipes, the question of how they join the account. One sheet at a time, each once the last has gone.
  const wantHandle = signedIn && profileReady && !!user && !user.handle && !handleAsked(user.uid)
  // The handle comes first; if the profile can't be read (offline), the sync question doesn't wait for it forever.
  const [profileWaited, setProfileWaited] = useState(false)
  useEffect(() => {
    if (syncPhase !== 'choose' || profileReady) return
    const t = setTimeout(() => setProfileWaited(true), 4000)
    return () => clearTimeout(t)
  }, [syncPhase, profileReady])
  const wantJoin = syncPhase === 'choose' && !joinLater && (profileReady || profileWaited)
  useEffect(() => {
    if (sheet) return
    const next = wantHandle ? 'handle' : wantJoin ? 'join' : null
    if (!next) return
    const t = setTimeout(() => {
      if (next === 'handle' && user) markHandleAsked(user.uid)
      setSheet(next)
    }, 420)
    return () => clearTimeout(t)
  }, [sheet, wantHandle, wantJoin, user])

  const signOut = async () => {
    try {
      await useAuth.getState().signOut()
      buzz('success')
      toast({ text: 'Signed out. Your recipes are still on this device.', icon: 'check' }, 4000)
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t sign out. Try again.', icon: 'info' })
    }
  }

  // ---- Backup ----
  const backup = async () => {
    if (busy) return
    buzz('light')
    setBusy('backup')
    try {
      const data = dataOf(useData.getState())
      await loadEaten().catch(() => {})
      const json = exportBackup(data, await collectImages(data), { eaten: useEaten.getState().entries })
      const name = backupFileName()
      const how = await deliverBackup(json, name)
      if (how === 'downloaded') {
        buzz('success')
        toast({ text: `Saved ${name}`, icon: 'check' }, 4000)
      } else if (how === 'shared') {
        buzz('success')
        toast({ text: 'Backup shared', icon: 'check' })
      } else if (how === 'copied') {
        buzz('success')
        toast(
          {
            text: inFrame()
              ? 'Downloads are blocked in this preview, so the backup was copied to your clipboard'
              : 'Backup copied to your clipboard. Paste it into a note or file to keep it',
            icon: 'info',
          },
          6000,
        )
      } else if (!isNative) {
        // No download, no share, no clipboard: show the text so it can be copied by hand.
        setManual(json)
      }
    } catch {
      buzz('error')
      toast({ text: 'Couldn’t make a backup. Try again.', icon: 'info' })
    } finally {
      setBusy(null)
    }
  }

  // ---- Restore ----
  const pickFile = () => {
    buzz('light')
    fileInput.current?.click()
  }

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    let text: string
    try {
      text = await file.text()
    } catch {
      buzz('error')
      toast({ text: 'Couldn’t read that file.', icon: 'info' })
      return
    }
    try {
      const parsed = parseBackupFile(text)
      setPending({ ...parsed, name: file.name })
    } catch (err) {
      buzz('error')
      toast({ text: err instanceof Error ? err.message : 'That file isn’t an Igloo Eats backup.', icon: 'info' }, 5000)
    }
  }

  const restore = async (mode: 'merge' | 'replace') => {
    if (!pending || busy) return
    setBusy('restore')
    try {
      const incoming = await internImages(pending.data)
      if (pending.eaten.length) await mergeEaten(pending.eaten).catch(() => 0)
      const before = useData.getState()
      const beforeRecipes = before.recipes
      swapData(() => {
        const cur = dataOf(useData.getState())
        const next: Data =
          mode === 'merge'
            ? mergeData(cur, incoming)
            : { ...incoming, settings: { ...incoming.settings, aiKey: cur.settings.aiKey } }
        useData.getState().replaceAll(next)
      }, () => {
        const after = useData.getState().recipes
        const n = Object.keys(after).length
        if (mode === 'replace') return `Restored ${plural(n, 'recipe')}`
        const added = Object.keys(after).filter((id) => !beforeRecipes[id]).length
        const updated = Object.keys(after).filter((id) => beforeRecipes[id] && beforeRecipes[id] !== after[id]).length
        if (!added && !updated) return 'Already up to date: nothing new in that backup'
        return `Merged: ${added} new${updated ? `, ${updated} updated` : ''}`
      })
      setPending(null)
    } catch {
      buzz('error')
      toast({ text: 'Couldn’t restore that backup.', icon: 'info' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="set-scroll scroll-y" ref={scroller}>
        <header className="set-head">
          <motion.h1 className="display set-title" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.04 }}>
            Settings
          </motion.h1>
        </header>

        <AccountGroup
          onSignIn={() => {
            buzz('light')
            addAccount()
          }}
          onHandle={() => {
            buzz('light')
            setSheet('handle')
          }}
          onJoin={() => {
            buzz('light')
            setJoinLater(false)
            setSheet('join')
          }}
          onSignOut={() => {
            buzz('light')
            setConfirm('signout')
          }}
        />

        <DeviceAccountsGroup />
        {signedIn && user && <ProfileGroup me={user.uid} />}
        {signedIn && <HouseholdGroup />}
        {signedIn && isNative && <NotificationsGroup />}

        <Group title="Appearance" index={1}>
          <div className="set-row stack">
            <RowHead tint={TINT.theme} icon={<Palette size={18} />} title="Theme" />
            <Seg
              id="theme"
              value={settings.theme}
              onChange={(theme) => set({ theme })}
              options={[
                { v: 'system', label: 'System', icon: <Monitor size={16} /> },
                { v: 'light', label: 'Light', icon: <Sun size={16} /> },
                { v: 'dark', label: 'Dark', icon: <Moon size={16} /> },
              ]}
            />
          </div>
          <MotionRow value={settings.motion === 'full' ? 'full' : 'system'} onChange={(motion) => set({ motion })} />
          <SwitchRow
            tint={TINT.archive}
            icon={<LibraryBig size={18} />}
            title="Moving archive"
            sub="Books drift and reshelve themselves behind your cookbooks"
            on={settings.movingArchive !== false}
            onChange={(on) => set({ movingArchive: on ? undefined : false })}
          />
        </Group>

        <Group title="Cooking" index={2}>
          <div className="set-row stack">
            <RowHead tint={TINT.units} icon={<Ruler size={18} />} title="Default units" sub="How ingredient amounts are shown" />
            <Seg
              id="units"
              value={settings.units}
              onChange={(units) => set({ units })}
              options={[
                { v: 'original', label: 'Original' },
                { v: 'us', label: 'US' },
                { v: 'metric', label: 'Metric' },
              ]}
            />
          </div>
          <SwitchRow
            tint={TINT.awake}
            icon={<Sunrise size={18} />}
            title="Keep screen on while cooking"
            sub="In cook mode, so it never dims mid-step"
            on={settings.keepAwake}
            onChange={(keepAwake) => set({ keepAwake })}
          />
          <SwitchRow
            tint={TINT.haptics}
            icon={<Vibrate size={18} />}
            title="Haptic feedback"
            sub="Little taps as you tick, swipe and save"
            on={settings.haptics}
            onChange={(haptics) => {
              // Turn the motor on before the confirming tick, or off after it.
              if (haptics) setHapticsEnabled(true)
              set({ haptics })
            }}
          />
          <div className="set-row stack">
            <RowHead tint={TINT.week} icon={<CalendarDays size={18} />} title="Week starts on" />
            <Seg
              id="week"
              value={settings.weekStart}
              onChange={(weekStart) => set({ weekStart })}
              options={[
                { v: 0, label: 'Sunday' },
                { v: 1, label: 'Monday' },
              ]}
            />
          </div>
        </Group>

        <NutritionGroup />

        <Group title="Import" index={3}>
          <AiKeyField value={settings.aiKey ?? ''} onChange={(v) => set({ aiKey: v.trim() || undefined })} />
          {!isNative && (
            <ProxyField value={settings.corsProxy ?? ''} onChange={(v) => set({ corsProxy: v.trim() || undefined })} />
          )}
          {!isNative && <YouTubeKeyField />}
          <AccountKeysRow />
        </Group>

        <Group title="Your data" index={4}>
          <div className="set-row stack set-storage">
            <div className="set-stats">
              <Stat n={recipeCount} label={recipeCount === 1 ? 'recipe' : 'recipes'} />
              <Stat n={cookbookCount} label={cookbookCount === 1 ? 'cookbook' : 'cookbooks'} />
              <Stat n={planCount} label={planCount === 1 ? 'planned meal' : 'planned meals'} />
            </div>
            <p className={`set-backend ${backend === 'memory' ? 'warn' : ''}`}>
              {backend === 'memory' ? <TriangleAlert size={15} /> : <HardDrive size={15} />}
              <span>{backendLabel(backend, usage)}</span>
            </p>
          </div>
          <ActionRow
            tint={TINT.backup}
            icon={busy === 'backup' ? <Spinner /> : <Download size={18} />}
            title="Back up recipes"
            sub="Everything, photos included, in one .json file"
            onClick={() => void backup()}
          />
          <ActionRow
            tint={TINT.restore}
            icon={busy === 'restore' ? <Spinner /> : <Upload size={18} />}
            title="Restore from backup"
            sub="Merge or replace from a .json file"
            onClick={pickFile}
          />
          <ActionRow
            tint={TINT.restore}
            icon={<ArchiveRestore size={18} />}
            title="Earlier copies"
            sub="Put recipes back in the cookbooks they were in on an earlier day"
            onClick={() => {
              buzz('light')
              setCopies(true)
            }}
          />
          <ActionRow
            tint={TINT.reset}
            icon={<RotateCcw size={18} />}
            title="Reset to sample recipes"
            onClick={() => {
              buzz('light')
              setConfirm('reset')
            }}
          />
          <ActionRow
            tint={TINT.wipe}
            icon={<Trash2 size={18} />}
            title="Delete everything"
            danger
            onClick={() => {
              buzz('light')
              setConfirm('wipe')
            }}
          />
        </Group>
        <input ref={fileInput} type="file" accept=".json,application/json,text/plain" hidden onChange={(e) => void onFile(e)} />

        <Group title="About" index={5}>
          <div className="set-row set-about">
            <AppIcon />
            <div className="set-about-text">
              <b className="display">Igloo Eats</b>
              <span className="faint">Version {appVersion}</span>
            </div>
          </div>
          {isNative && <UpdateRow />}
          <div className="set-row stack set-about-copy">
            <p>Your recipe box: save recipes from any link, plan the week, build the shopping list and cook step by step.</p>
            <p className="set-private">
              <Lock size={15} />{' '}
              {signedIn
                ? 'Your recipes sync through your own account and stay on this device too. No tracking.'
                : authStatus === 'disabled'
                  ? 'Everything stays on this device. No account, no tracking.'
                  : 'Everything stays on this device unless you sign in to sync. No tracking.'}
            </p>
          </div>
        </Group>

        <p className="set-sign faint">Every recipe you love, kept cool.</p>
      </div>

      <div className="set-bar">
        <motion.div className="set-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn set-back" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <motion.h2 className="set-bar-title" style={{ opacity: barBg }}>
          Settings
        </motion.h2>
        <span style={{ width: 44 }} />
      </div>

      {/* Restore: merge or replace */}
      <Sheet open={!!pending} onClose={() => !busy && setPending(null)} title="Restore backup">
        {pending && (
          <div className="set-restore">
            <div className="set-file">
              <span className="set-tile">
                <FileJson size={18} />
              </span>
              <span className="set-file-text">
                <b>{pending.name}</b>
                <span className="faint">{pending.exportedAt ? `Made ${fmtWhen(pending.exportedAt)}` : 'Igloo Eats backup'}</span>
              </span>
            </div>
            <div className="set-stats in-sheet">
              <Stat n={Object.keys(pending.data.recipes).length} label="recipes" />
              <Stat n={Object.keys(pending.data.collections).length} label="cookbooks" />
              <Stat n={pending.data.plan.length} label="planned meals" />
            </div>
            {pending.missingPhotos > 0 && (
              <p className="set-note">
                {plural(pending.missingPhotos, 'photo')} weren’t in this backup, so {pending.missingPhotos === 1 ? 'that recipe shows' : 'those recipes show'} a plain cover.
              </p>
            )}
            <ChoiceButton
              icon={<GitMerge size={20} />}
              title="Merge"
              sub="Adds what’s new and keeps the latest copy of each recipe. Nothing here is removed."
              primary
              disabled={!!busy}
              onClick={() => void restore('merge')}
            />
            <ChoiceButton
              icon={<Replace size={20} />}
              title="Replace"
              sub={`Swaps the ${plural(recipeCount, 'recipe')} on this device for the backup’s ${Object.keys(pending.data.recipes).length}.`}
              danger
              disabled={!!busy}
              onClick={() => void restore('replace')}
            />
            <p className="faint set-undo-hint">You can undo either for a few seconds afterwards.</p>
          </div>
        )}
      </Sheet>

      <ConfirmSheet
        open={confirm === 'reset'}
        onClose={() => setConfirm(null)}
        title="Reset to sample recipes?"
        body={`Your recipes, cookbooks, meal plan and shopping list are swapped for the starter set${signedIn ? ', on every device signed in to your account' : ''}. Your settings stay as they are.`}
        confirmLabel="Reset"
        icon={<RotateCcw size={18} />}
        onConfirm={() => {
          setConfirm(null)
          swapData(() => useData.getState().resetToSamples(), () => 'Sample recipes are back')
        }}
        onBackup={() => void backup()}
      />
      <ConfirmSheet
        open={confirm === 'wipe'}
        onClose={() => setConfirm(null)}
        title="Delete everything?"
        body={`This removes ${plural(recipeCount, 'recipe')}, ${plural(cookbookCount, 'cookbook')}, your meal plan and your shopping list from this device${signedIn ? ' and from your account, so from every device signed in to it' : ''}. Settings stay.`}
        confirmLabel="Delete everything"
        danger
        icon={<Trash2 size={18} />}
        onConfirm={() => {
          setConfirm(null)
          swapData(() => {
            const st = useData.getState()
            st.replaceAll({ version: 1, recipes: {}, collections: {}, plan: [], groceries: [], settings: st.settings })
          }, () => 'Everything deleted')
        }}
        onBackup={() => void backup()}
      />

      <Sheet open={!!manual} onClose={() => setManual(null)} title="Copy your backup" size="full">
        <ManualBackup json={manual ?? ''} />
      </Sheet>

      <ConfirmSheet
        open={confirm === 'signout'}
        onClose={() => setConfirm(null)}
        title="Sign out?"
        body={
          (syncPending > 0
            ? `Your recipes stay on this device, but ${plural(syncPending, 'change')} ${syncPending === 1 ? 'hasn’t' : 'haven’t'} reached your account yet and will only be here.`
            : 'Your recipes stay on this device. They stop syncing until you sign in again.') +
          (otherAccounts ? ' The other accounts on this device stay as they are.' : '')
        }
        confirmLabel="Sign out"
        icon={<LogOut size={18} />}
        onConfirm={() => {
          setConfirm(null)
          void signOut()
        }}
      />
      <OnDemand open={copies}>
        <EarlierCopiesSheet open={copies} onClose={() => setCopies(false)} />
      </OnDemand>
      <OnDemand open={sheet === 'handle'}>
        <HandleSheet open={sheet === 'handle'} onClose={closeSheet} />
      </OnDemand>
      <OnDemand open={sheet === 'join'}>
        <JoinSheet
          open={sheet === 'join'}
          onClose={() => {
            if (useSync.getState().phase === 'choose') setJoinLater(true)
            closeSheet()
          }}
        />
      </OnDemand>
    </>
  )
}

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

/**
 * Applies a whole-data change with an Undo toast. Photos only the old data used are deleted once the
 * undo window has passed; undoing removes photos only the new data used.
 */
function swapData(apply: () => void, message: () => string) {
  const prev = dataOf(useData.getState())
  // Restoring, resetting or deleting everything: an earlier copy is kept first (Settings > Earlier copies).
  void takeSnapshot('restore', prev)
  apply()
  const next = dataOf(useData.getState())
  buzz('success')
  let undone = false
  const dropUnused = (from: Data, to: Data) => {
    const keep = imageRefs(to)
    for (const ref of imageRefs(from)) if (!keep.has(ref)) void deleteImage(ref)
  }
  const timer = setTimeout(() => !undone && dropUnused(prev, next), 10_000)
  toast({
    text: message(),
    icon: 'check',
    action: {
      label: 'Undo',
      run: () => {
        undone = true
        clearTimeout(timer)
        useData.getState().replaceAll(prev)
        dropUnused(next, prev)
      },
    },
  })
}

function inFrame(): boolean {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
}

/**
 * Gets the backup off the device: a file download in a normal browser tab; in the Android app or a
 * sandboxed preview (where downloads are refused), the share sheet or the clipboard.
 */
async function deliverBackup(json: string, name: string, type = 'application/json'): Promise<'downloaded' | 'shared' | 'copied' | 'failed'> {
  if (!isNative && !inFrame()) {
    try {
      const url = URL.createObjectURL(new Blob([json], { type }))
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.rel = 'noopener'
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      return 'downloaded'
    } catch {
      /* fall back below */
    }
  }
  // Android's share sheet can't carry very large text; the clipboard can.
  if (isNative && json.length > 400_000) return (await copyText(json)) ? 'copied' : 'failed'
  return share({ title: name, text: json })
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function backendLabel(b: 'idb' | 'local' | 'memory' | null, usage: number | null): string {
  const size = usage && usage > 0 ? ` · ${fmtBytes(usage)}` : ''
  switch (b) {
    case 'idb':
      return `Saved on this device (IndexedDB)${size}`
    case 'local':
      return `Saved on this device (browser storage)${size}`
    case 'memory':
      return 'This browser won’t let Igloo Eats save, so changes last until you close it. Back up to keep them.'
    default:
      return 'Checking storage…'
  }
}

function fmtBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function fmtWhen(ms: number) {
  try {
    return WHEN.format(new Date(ms))
  } catch {
    return new Date(ms).toLocaleString()
  }
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/** Account: sign in, or who you are and how sync is doing. */
function AccountGroup({ onSignIn, onHandle, onJoin, onSignOut }: { onSignIn: () => void; onHandle: () => void; onJoin: () => void; onSignOut: () => void }) {
  const status = useAuth((s) => s.status)
  const user = useAuth((s) => s.user)
  const phase = useSync((s) => s.phase)
  const active = useAccounts((r) => r.accounts.find((a) => a.uid === r.active) ?? null)

  if (status === 'disabled') {
    return (
      <Group title="Account" index={0}>
        <div className="set-row">
          <RowHead tint={TINT.off} icon={<CloudOff size={18} />} title="Accounts aren’t set up in this build yet" sub="Everything stays on this device for now." />
        </div>
      </Group>
    )
  }

  if (!active) {
    return (
      <Group title="Account" index={0}>
        <button type="button" className="set-row set-tap set-signin" onClick={onSignIn}>
          <RowHead tint={TINT.account} icon={<Cloud size={18} />} title="Sign in to sync your recipes" sub="Keep recipes, cookbooks, plans and lists on all your devices" />
          <ChevronRight size={18} className="set-chev" />
        </button>
      </Group>
    )
  }

  const me = user?.uid === active.uid ? user : active
  const ended = status === 'signedOut'
  const name = me.displayName || me.email?.split('@')[0] || 'You'
  return (
    <Group title="Account" index={0}>
      <div className="set-row set-me">
        <Avatar name={me.displayName || me.email} photo={me.photoURL} size={52} />
        <span className="set-me-text">
          <b>{name}</b>
          {me.handle ? (
            <button type="button" className="set-me-handle" onClick={onHandle} disabled={ended} aria-label={`Your handle, @${me.handle}. Change it`}>
              @{me.handle}
            </button>
          ) : status === 'signedIn' ? (
            <button type="button" className="set-me-pick" onClick={onHandle}>
              <AtSign size={14} /> Choose a handle
            </button>
          ) : null}
          {me.email && me.email !== name && <span className="set-me-email">{me.email}</span>}
        </span>
      </div>
      {ended ? (
        <ActionRow
          tint="var(--gold)"
          icon={<LogIn size={18} />}
          title="Sign in again"
          sub="You were signed out on this device. Your recipes here are kept, and sync picks up where it left off."
          onClick={() => {
            buzz('light')
            signInAgain(active.uid)
          }}
        />
      ) : phase === 'choose' ? (
        <ActionRow
          tint="var(--gold)"
          icon={<GitMerge size={18} />}
          title="Finish setting up sync"
          sub="Sync starts once you choose how this phone’s recipes join your account"
          onClick={onJoin}
        />
      ) : (
        <SyncRow />
      )}
      {!ended && <ActionRow tint={TINT.signout} icon={<LogOut size={18} />} title="Sign out" sub="Stops syncing here. Your recipes stay on this device" onClick={onSignOut} />}
      <ActionRow
        tint={TINT.wipe}
        icon={<Trash2 size={18} />}
        title="Remove from this device"
        sub="Signs you out and deletes your recipes from this device. They stay in your account"
        danger
        onClick={() => {
          buzz('light')
          askRemove(active.uid)
        }}
      />
    </Group>
  )
}

/**
 * The other accounts on this device: one tap switches (no signing in again), each can be removed, and another added.
 * "Who's cooking?" asks at launch on a shared device. Anyone holding the device can switch: it says so.
 */
function DeviceAccountsGroup() {
  const status = useAuth((s) => s.status)
  const accounts = useAccounts((r) => r.accounts)
  const active = useAccounts((r) => r.active)
  const whosCooking = useAccounts((r) => r.whosCooking)
  if (status === 'disabled' || !accounts.length) return null
  const others = accounts.filter((a) => a.uid !== active)
  return (
    <Group title="Accounts on this device" index={0.3}>
      {others.map((a) => (
        <OtherAccountRow key={a.uid} a={a} />
      ))}
      <ActionRow
        tint={TINT.account}
        icon={<UserPlus size={18} />}
        title="Add another account"
        sub="After that, switching takes one tap, with no signing in again"
        onClick={() => {
          buzz('light')
          addAccount()
        }}
      />
      <SwitchRow
        tint={TINT.motion}
        icon={<Users size={18} />}
        title="Ask “Who’s cooking?”"
        sub="For a shared kitchen screen: pick whose recipes to open when the app starts, once two or more accounts are here"
        on={whosCooking}
        onChange={setWhosCooking}
      />
      <div className="set-row stack set-about-copy">
        <p className="set-private">
          <Users size={15} /> Anyone using this device can switch to these accounts. Remove an account to sign it out here.
        </p>
      </div>
    </Group>
  )
}

function OtherAccountRow({ a }: { a: SavedAccount }) {
  const name = accountName(a)
  return (
    <div className="set-row set-acct">
      <button
        type="button"
        className="set-acct-main set-tap"
        onClick={() => {
          buzz('selection')
          void switchAccount(a.uid)
        }}
      >
        <Avatar name={a.displayName || a.email} photo={a.photoURL} size={40} />
        <span className="set-row-text">
          <b>{name}</b>
          <span className={a.expired ? 'set-acct-warn' : ''}>{a.expired ? 'Signed out here. Tap to sign in again' : (a.email ?? '')}</span>
        </span>
        <span className="set-acct-switch">{a.expired ? 'Sign in' : 'Switch'}</span>
      </button>
      <button
        type="button"
        className="icon-btn set-acct-remove"
        aria-label={`Remove ${name} from this device`}
        onClick={() => {
          buzz('light')
          askRemove(a.uid)
        }}
      >
        <X size={18} />
      </button>
    </div>
  )
}

/**
 * Your profile: what the friends you've added see of your recipes (lib/cloud/social/showcase), and a look at it as
 * they see it. Both on unless turned off; changes go out a moment later.
 */
function ProfileGroup({ me }: { me: string }) {
  const showFav = useData((s) => s.settings.showFavorites !== false)
  const showRated = useData((s) => s.settings.showRatings !== false)
  const status = useShowcase((s) => s.status)
  const set = (patch: Partial<Settings>) => {
    useData.getState().setSettings(patch)
    publishSoon()
  }
  return (
    <Group title="Your profile" index={0.5}>
      <SwitchRow
        tint={TINT.haptics}
        icon={<Heart size={18} />}
        title="Show my favourites"
        sub="Your 60 most recent, on your profile"
        on={showFav}
        onChange={(on) => set({ showFavorites: on })}
      />
      <SwitchRow
        tint={TINT.motion}
        icon={<Star size={18} />}
        title="Show my ratings"
        sub="Recipes you’ve rated, with your stars"
        on={showRated}
        onChange={(on) => set({ showRatings: on })}
      />
      <ActionRow
        tint={TINT.theme}
        icon={<UserRound size={18} />}
        title="See how friends see you"
        sub={status === 'setup' ? 'Friends can’t see it yet: the updated security rules aren’t published' : 'Your profile, as it looks to them'}
        onClick={() => {
          buzz('light')
          openProfile(me)
        }}
      />
      <div className="set-row stack set-about-copy">
        <p className="set-private">
          <Lock size={15} /> Only friends you’ve added can see these. Your notes, cookbooks and plans always stay private.
        </p>
      </div>
    </Group>
  )
}

/**
 * The household of the person showing (lib/cloud/household): one meal plan and one shopping list shared with up to five
 * others. Opens it, answers an invitation, or starts one.
 */
function HouseholdGroup() {
  const h = useHousehold((s) => s.household)
  const me = useHousehold((s) => s.uid)
  const invites = useHousehold((s) => s.invites)
  const people = useSocial((s) => s.people)
  const names = h ? h.members.map((m) => (m.uid === me ? 'You' : shortName(people[m.uid] ?? (m.name ? { displayName: m.name } : null)))) : []
  return (
    <Group title="Household" index={0.55}>
      {h ? (
        <ActionRow
          tint={TINT.account}
          icon={<House size={18} />}
          title={h.name}
          sub={`${membersLine(names)} · one meal plan and one shopping list`}
          onClick={() => {
            buzz('light')
            openHouseholdSheet({ kind: 'manage' })
          }}
        />
      ) : (
        <ActionRow
          tint={TINT.account}
          icon={<Users size={18} />}
          title="Plan and shop together"
          sub="Share one meal plan and one live shopping list with the people you live with"
          onClick={() => {
            buzz('light')
            openHouseholdSheet({ kind: 'create' })
          }}
        />
      )}
      {invites.map((inv) => (
        <ActionRow
          key={inv.id}
          tint="var(--gold)"
          icon={<Mail size={18} />}
          title={`Invitation to ${inv.name}`}
          sub={`From ${shortName(people[inv.from])}. Tap to answer.`}
          onClick={() => {
            buzz('light')
            openInvite(inv.id)
          }}
        />
      ))}
    </Group>
  )
}

/** Notifications on this phone (lib/cloud/push): allowed or not, and which kinds. Android app, signed in. */
function NotificationsGroup() {
  const status = usePush((s) => s.status)
  const prefs = usePush((s) => s.prefs)
  return (
    <Group title="Notifications" index={0.6}>
      {status === 'on' ? (
        <>
          <SwitchRow
            tint={TINT.account}
            icon={<MessageCircle size={18} />}
            title="Messages"
            sub="When a friend messages you"
            on={prefs.messages}
            onChange={(on) => void setPushPref('messages', on)}
          />
          <SwitchRow
            tint={TINT.haptics}
            icon={<BookHeart size={18} />}
            title="Recipes sent to you"
            sub="When a friend sends you a recipe"
            on={prefs.recipes}
            onChange={(on) => void setPushPref('recipes', on)}
          />
          <SwitchRow
            tint={TINT.motion}
            icon={<MessagesSquare size={18} />}
            title="Comments"
            sub="On recipes you’ve shared or been sent"
            on={prefs.comments}
            onChange={(on) => void setPushPref('comments', on)}
          />
          <SwitchRow
            tint={TINT.units}
            icon={<House size={18} />}
            title="Household"
            sub="When someone adds to your shared list or plans a meal (a few at a time, never one by one)"
            on={prefs.household}
            onChange={(on) => void setPushPref('household', on)}
          />
        </>
      ) : status === 'denied' ? (
        <ActionRow
          tint="var(--gold)"
          icon={<BellOff size={18} />}
          title="Notifications are off"
          sub="They’re turned off for Igloo Eats in Android’s settings. Tap to open them."
          onClick={() => {
            buzz('light')
            void openNotificationSettings().catch(() => toast({ text: 'Open Android Settings > Apps > Igloo Eats > Notifications.', icon: 'info' }, 6000))
          }}
        />
      ) : (
        <ActionRow
          tint={TINT.account}
          icon={<Bell size={18} />}
          title="Turn on notifications"
          sub="Know when friends message you or send you a recipe"
          onClick={() => {
            buzz('light')
            void enablePush()
          }}
        />
      )}
    </Group>
  )
}

/** Synced / syncing / offline (will sync) / couldn’t sync (tap to retry). */
function SyncRow() {
  const auth = useAuth((s) => s.status)
  const phase = useSync((s) => s.phase)
  const status = useSync((s) => s.status)
  const pending = useSync((s) => s.pending)
  const error = useSync((s) => s.error)
  const retry = useSync((s) => s.retry)

  let tint = 'var(--basil)'
  let icon: ReactNode = <CloudCheck size={18} />
  let title = 'Synced'
  let sub = 'Everything is up to date on all your devices'
  let spin = false
  if (auth === 'loading' || phase === 'idle' || phase === 'joining') {
    tint = TINT.account
    icon = <RefreshCw size={18} />
    spin = true
    title = 'Connecting…'
    sub = auth === 'loading' ? 'Picking up where you left off' : 'Looking at what’s in your account'
  } else if (status === 'syncing') {
    tint = TINT.account
    icon = <RefreshCw size={18} />
    spin = true
    title = 'Syncing…'
    sub = pending ? `${plural(pending, 'change')} on the way` : 'Checking for changes'
  } else if (status === 'offline') {
    tint = 'var(--gold)'
    icon = <CloudOff size={18} />
    title = 'Offline'
    sub = pending
      ? `${plural(pending, 'change')} saved here. ${pending === 1 ? 'It syncs' : 'They sync'} when you’re back online.`
      : 'Changes are saved here and sync when you’re back online'
  } else if (status === 'error') {
    tint = 'var(--danger)'
    icon = <CloudAlert size={18} />
    title = 'Couldn’t sync'
    sub = `${error ?? 'Something went wrong.'} Tap to try again.`
  }

  const head = (
    <span className="set-row-head">
      <Tile tint={tint}>
        {spin ? (
          <motion.span style={{ display: 'grid' }} animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1.1, ease: 'linear' }}>
            {icon}
          </motion.span>
        ) : (
          <motion.span key={title} style={{ display: 'grid' }} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 640, damping: 22 }}>
            {icon}
          </motion.span>
        )}
      </Tile>
      <span className="set-row-text" aria-live="polite">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
    </span>
  )
  if (status === 'error') {
    return (
      <button
        type="button"
        className="set-row set-tap"
        onClick={() => {
          buzz('light')
          retry()
        }}
      >
        {head}
        <RefreshCw size={17} className="set-chev" />
      </button>
    )
  }
  return <div className="set-row">{head}</div>
}

/** Animations: follow the phone's "reduce motion" request, or play them anyway. */
function MotionRow({ value, onChange }: { value: 'system' | 'full'; onChange: (v: 'system' | 'full') => void }) {
  const phoneAsks = usePhoneReducesMotion()
  return (
    <div className="set-row stack">
      <RowHead tint={TINT.motion} icon={<Sparkles size={18} />} title="Animations" sub="Swipes, transitions and the import scan" />
      <Seg
        id="motion"
        value={value}
        onChange={onChange}
        options={[
          { v: 'system', label: 'Follow phone', icon: <Smartphone size={16} /> },
          { v: 'full', label: 'Always on', icon: <Sparkles size={16} /> },
        ]}
      />
      {phoneAsks && (
        <p className="set-note" role="status">
          {value === 'full'
            ? 'Your phone has animations turned down. Igloo Eats is playing them anyway.'
            : 'Your phone has animations turned down, so Igloo Eats is keeping things still. Choose Always on to play them anyway.'}
        </p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Nutrition: what shows, the daily goal, the eaten log, exports (lib/nutrition)
// ---------------------------------------------------------------------------

const TINT_N = { kcal: 'var(--heart)', cost: 'var(--basil)', card: 'var(--violet)', goal: 'var(--gold)', log: '#7fd6ff', file: 'var(--basil)', reset: 'var(--gold)' }

function NutritionGroup() {
  const prefs = useNutritionPrefs()
  const today = useEatenToday()
  const [log, setLog] = useState(false)
  const prices = Object.keys(prefs.prices).length
  const goal = (d: number) => {
    buzz('selection')
    const next = Math.max(1000, Math.min(5000, prefs.goal + d))
    setNutritionPrefs({ goal: next === DEFAULT_GOAL ? undefined : next })
  }
  const exportFile = async (text: string, name: string) => {
    buzz('light')
    const how = await deliverBackup(text, name, 'text/csv')
    if (how === 'downloaded') toast({ text: `Saved ${name}`, icon: 'check' }, 3000)
    else if (how === 'shared') toast({ text: 'Shared', icon: 'check' })
    else if (how === 'copied') toast({ text: 'Copied to your clipboard', icon: 'check' })
    else toast({ text: 'Couldn’t export that. Try again.', icon: 'info' })
  }
  return (
    <Group title="Nutrition" index={2.5}>
      <SwitchRow
        tint={TINT_N.kcal}
        icon={<Flame size={18} />}
        title="Calories and macros"
        sub="Per serving on recipes, a day’s total on the plan"
        on={prefs.calories}
        onChange={(on) => setNutritionPrefs({ calories: on ? undefined : false })}
      />
      <SwitchRow
        tint={TINT_N.cost}
        icon={<Tag size={18} />}
        title="Cost estimates"
        sub="About what a serving costs at typical US prices"
        on={prefs.cost}
        onChange={(on) => setNutritionPrefs({ cost: on ? undefined : false })}
      />
      {prefs.calories && (
        <SwitchRow
          tint={TINT_N.card}
          icon={<LayoutGrid size={18} />}
          title="Calories on recipe cards"
          sub="A kcal chip on each card in your recipes"
          on={prefs.cardKcal}
          onChange={(on) => setNutritionPrefs({ cardKcal: on ? true : undefined })}
        />
      )}
      {prefs.calories && (
        <div className="set-row">
          <RowHead tint={TINT_N.goal} icon={<Target size={18} />} title="Daily calorie goal" sub={`${kcal(prefs.goal)} kcal`} />
          <div className="stepper set-goal">
            <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="Lower goal" onClick={() => goal(-50)}>
              <Minus size={18} strokeWidth={2.6} />
            </motion.button>
            <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="Raise goal" onClick={() => goal(50)}>
              <Plus size={18} strokeWidth={2.6} />
            </motion.button>
          </div>
        </div>
      )}
      {prefs.calories && (
        <ActionRow
          tint={TINT_N.log}
          icon={<Utensils size={18} />}
          title={`Eaten today: ${kcal(today.total.calories)} kcal`}
          sub={today.entries.length ? `${plural(today.entries.length, 'meal')} logged with “I ate this”` : 'Log a meal with “I ate this” on a recipe'}
          onClick={() => {
            buzz('light')
            setLog(true)
          }}
        />
      )}
      <ActionRow
        tint={TINT_N.file}
        icon={<FileSpreadsheet size={18} />}
        title="Export nutrition"
        sub="Every recipe per serving, as a spreadsheet (CSV)"
        onClick={() => void exportFile(nutritionCsv(Object.values(useData.getState().recipes)), 'igloo-eats-nutrition.csv')}
      />
      {prices > 0 && (
        <ActionRow
          tint={TINT_N.reset}
          icon={<RotateCcw size={18} />}
          title="Forget my prices"
          sub={`${plural(prices, 'price')} you set. Typical US prices come back`}
          onClick={() => {
            const before = prefs.prices
            clearPrices()
            buzz('warning')
            toast({ text: 'Your prices are forgotten', icon: 'trash', action: { label: 'Undo', run: () => { for (const [k, p] of Object.entries(before)) setPrice(k, p) } } })
          }}
        />
      )}
      <OnDemand open={log}>
        <EatenSheet open={log} onClose={() => setLog(false)} onExport={(entries) => void exportFile(eatenCsv(entries), 'igloo-eats-eaten.csv')} />
      </OnDemand>
    </Group>
  )
}

/** The eaten log: the last two weeks by day, each entry removable, and the export. */
function EatenSheet({ open, onClose, onExport }: { open: boolean; onClose: () => void; onExport: (entries: EatenEntry[]) => void }) {
  const entries = useEaten((s) => s.entries)
  const prefs = useNutritionPrefs()
  const days = [...new Set(entries.map((e) => e.day))].sort().reverse().slice(0, 14)
  return (
    <Sheet open={open} onClose={onClose} title="What I ate" size="full">
      <div className="set-eaten">
        {!days.length && (
          <div className="empty">
            <Apple size={30} />
            <h3>Nothing logged yet</h3>
            <p>Tap “I ate this” on a recipe, or at the end of cook mode, and it shows here.</p>
          </div>
        )}
        {days.map((day) => {
          const { entries: list, total } = dayTotals(entries, day)
          const d = fromKey(day)
          return (
            <section key={day} className="set-eaten-day">
              <h3>
                <span>{relativeDay(day) ?? `${fmtWeekdayLong(d)}, ${fmtMonthDay(d)}`}</span>
                <b className={(total.calories ?? 0) > prefs.goal ? 'over' : ''}>
                  {kcal(total.calories)} <small>of {kcal(prefs.goal)} kcal</small>
                </b>
              </h3>
              <ul>
                {list.map((e) => (
                  <li key={e.id} className="set-eaten-row">
                    <span>
                      <b>{e.title}</b>
                      <small className="faint">
                        {e.meal ? e.meal[0].toUpperCase() + e.meal.slice(1) : 'Meal'} · {e.servings === 1 ? '1 serving' : `${e.servings} servings`} ·{' '}
                        {new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </small>
                    </span>
                    <span className="set-eaten-kcal">{kcal((e.per.calories ?? 0) * e.servings)} kcal</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove ${e.title}`}
                      onClick={() => {
                        buzz('warning')
                        removeEaten(e.id)
                        toast({ text: `Removed ${e.title}`, icon: 'trash', action: { label: 'Undo', run: () => void mergeEaten([e]) } })
                      }}
                    >
                      <X size={18} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
        {entries.length > 0 && (
          <button type="button" className="btn btn-soft btn-block" onClick={() => onExport(entries)}>
            <FileSpreadsheet size={18} /> Export the log (CSV)
          </button>
        )}
        <p className="set-eaten-note faint">Kept on this device for whoever’s signed in. A calorie tracker can pick these up once it’s connected.</p>
      </div>
    </Sheet>
  )
}

function Group({ title, index, children }: { title: string; index: number; children: ReactNode }) {
  return (
    <motion.section
      className="set-group"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring, delay: 0.06 + index * 0.04 }}
    >
      <h2 className="set-group-title">{title}</h2>
      <div className="set-card">{children}</div>
    </motion.section>
  )
}

function Tile({ tint, children }: { tint: string; children: ReactNode }) {
  return (
    <span className="set-tile" style={{ '--t': tint } as CSSProperties}>
      {children}
    </span>
  )
}

function RowHead({ tint, icon, title, sub }: { tint: string; icon: ReactNode; title: string; sub?: string }) {
  return (
    <span className="set-row-head">
      <Tile tint={tint}>{icon}</Tile>
      <span className="set-row-text">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
    </span>
  )
}

function ActionRow({ tint, icon, title, sub, onClick, danger }: { tint: string; icon: ReactNode; title: string; sub?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" className={`set-row set-tap ${danger ? 'danger' : ''}`} onClick={onClick}>
      <RowHead tint={tint} icon={icon} title={title} sub={sub} />
      <ChevronRight size={18} className="set-chev" />
    </button>
  )
}

/** iOS / Material style switch: the thumb springs across and stretches while pressed. */
function SwitchRow({ tint, icon, title, sub, on, onChange }: { tint: string; icon: ReactNode; title: string; sub?: string; on: boolean; onChange: (on: boolean) => void }) {
  const [pressed, setPressed] = useState(false)
  const release = () => setPressed(false)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="set-row set-tap"
      onPointerDown={() => setPressed(true)}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onClick={() => {
        onChange(!on)
        buzz('selection')
      }}
    >
      <RowHead tint={tint} icon={icon} title={title} sub={sub} />
      <span className={`set-switch ${on ? 'on' : ''}`} aria-hidden>
        <motion.span
          className="set-thumb"
          initial={false}
          animate={{ x: on ? (pressed ? 14 : 20) : 0, width: pressed ? 32 : 26 }}
          transition={{ type: 'spring', stiffness: 700, damping: 32 }}
        >
          <AnimatePresence initial={false}>
            {on && (
              <motion.span
                className="set-thumb-check"
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 700, damping: 26 }}
              >
                <Check size={14} strokeWidth={3.4} />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.span>
      </span>
    </button>
  )
}

function Seg<T extends string | number>({ id, value, options, onChange }: { id: string; value: T; options: { v: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="set-seg" role="radiogroup" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = o.v === value
        return (
          <button
            key={String(o.v)}
            type="button"
            role="radio"
            aria-checked={on}
            className={on ? 'on' : ''}
            onClick={() => {
              if (on) return
              buzz('selection')
              onChange(o.v)
            }}
          >
            {on && <motion.span layoutId={`set-seg-${id}`} className="set-seg-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
            <span className="set-seg-label">
              {o.icon}
              {o.label}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function AiKeyField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  const [shown, setShown] = useState(false)
  const [check, setCheck] = useState<{ state: 'idle' | 'busy' | 'ok' } | { state: 'bad'; msg: string }>({ state: 'idle' })
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value))
  }, [value])
  const t = text.trim()
  const looksOff = !!t && !t.startsWith('sk-')
  const runCheck = async () => {
    buzz('light')
    setCheck({ state: 'busy' })
    const { checkAiKey } = await import('../lib/ai')
    const msg = await checkAiKey(t)
    if (msg) {
      buzz('warning')
      setCheck({ state: 'bad', msg })
    } else {
      buzz('success')
      setCheck({ state: 'ok' })
    }
  }
  return (
    <div className="set-row stack">
      <RowHead
        tint={TINT.ai}
        icon={<Sparkles size={18} />}
        title="AI import"
        sub={t ? 'Read with AI is on' : 'Optional: your own Anthropic API key'}
      />
      <label className={`field set-field ${looksOff || check.state === 'bad' ? 'bad' : ''}`}>
        <input
          value={text}
          type={shown ? 'text' : 'password'}
          onChange={(e) => {
            setText(e.target.value)
            setCheck({ state: 'idle' })
            onChange(e.target.value)
          }}
          placeholder="sk-ant-..."
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          aria-label="Anthropic API key"
        />
        {check.state === 'ok' && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="set-field-ok">
            <Check size={16} strokeWidth={3} />
          </motion.span>
        )}
        <button
          type="button"
          className="icon-btn set-field-btn"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? 'Hide key' : 'Show key'}
        >
          {shown ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </label>
      {t && !looksOff && (
        <button type="button" className="btn btn-soft set-check" onClick={runCheck} disabled={check.state === 'busy'}>
          {check.state === 'busy' ? <Spinner /> : <Check size={16} />}
          {check.state === 'busy' ? 'Checking' : check.state === 'ok' ? 'Key works' : 'Check key'}
        </button>
      )}
      <p className="set-help">
        {looksOff
          ? 'Anthropic keys start with sk-ant-'
          : check.state === 'bad'
            ? check.msg
            : 'Lets Claude read captions, video transcripts and photos of cookbook pages, and answer your cooking questions. It is never put in backups. Each use costs a few cents on your Anthropic account.'}
      </p>
    </div>
  )
}

/**
 * Keys that stay with the account: on, the Anthropic (and YouTube) key is saved privately in the account and every
 * device signed in to it fills it in, so the Echo Show never needs it typed. Shown while signed in.
 */
function AccountKeysRow() {
  const auth = useAuth((s) => s.status)
  const ready = useAccountKeys((s) => s.ready)
  const saved = useAccountKeys((s) => s.saved)
  const busy = useAccountKeys((s) => s.busy)
  if (!cloudEnabled || auth !== 'signedIn') return null
  const sub = !ready
    ? 'Checking your account…'
    : saved
      ? 'Saved privately in your account. Any phone, tablet or Echo Show you sign in on fills it in by itself.'
      : 'Off: each device needs its own key. Turn on to save it privately in your account, so devices you sign in on fill it in.'
  return (
    <SwitchRow
      tint={TINT.ai}
      icon={busy ? <Spinner /> : <KeyRound size={18} />}
      title="Keep my key with my account"
      sub={sub}
      on={saved}
      onChange={(on) => {
        if (busy || !ready) return
        void setKeysInAccount(on)
          .then((ok) => {
            if (!on) toast({ text: 'Taken out of your account. Devices that have it keep it.', icon: 'check' })
            else if (ok) toast({ text: 'Saved with your account', icon: 'check' })
            else toast({ text: 'Add your key above first', icon: 'info' })
          })
          .catch(() => toast({ text: 'Couldn’t reach your account. Try again.', icon: 'info' }))
      }}
    />
  )
}

/** "Check for updates" (Android app): opens the update sheet and asks GitHub for the newest build. */
function UpdateRow() {
  const status = useUpdate((s) => s.status)
  const latest = useUpdate((s) => s.latest)
  const sub =
    status === 'checking'
      ? 'Checking…'
      : status === 'current'
        ? 'You have the latest version'
        : (status === 'available' || status === 'permission' || status === 'downloading' || status === 'installing') && latest
          ? `Igloo Eats ${latest.versionName} is ready to install`
          : 'New versions install right here, keeping your recipes'
  return (
    <ActionRow
      tint={TINT.update}
      icon={<RefreshCw size={18} />}
      title={status === 'available' ? 'Update available' : 'Check for updates'}
      sub={sub}
      onClick={() => {
        buzz('light')
        openUpdateSheet()
        if (status !== 'downloading' && status !== 'installing') void checkForUpdate()
      }}
    />
  )
}

function ProxyField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value)
  // Follow outside changes (e.g. a restore) without fighting the user's own typing.
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value))
  }, [value])
  const t = text.trim()
  const bad = !!t && !/^https?:\/\/\S+$/i.test(t)
  return (
    <div className="set-row stack">
      <RowHead tint={TINT.proxy} icon={<Globe size={18} />} title="CORS proxy for web imports" sub="Optional" />
      <label className={`field set-field ${bad ? 'bad' : ''}`}>
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            onChange(e.target.value)
          }}
          placeholder="https://corsproxy.io/?url="
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
        />
        {t && !bad && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="set-field-ok">
            <Check size={16} strokeWidth={3} />
          </motion.span>
        )}
      </label>
      <p className="set-help">
        {bad
          ? 'That should be a web address starting with https://'
          : 'Only needed in a browser: the Android app fetches recipe pages directly.'}
      </p>
    </div>
  )
}

/** Browser only: a YouTube Data API key lets "Watch it made" search YouTube (the Android app reads YouTube directly). */
function YouTubeKeyField() {
  const value = useYouTubeKey((s) => s.key)
  const [text, setText] = useState(value)
  const [shown, setShown] = useState(false)
  const [check, setCheck] = useState<{ state: 'idle' | 'busy' | 'ok' } | { state: 'bad'; msg: string }>({ state: 'idle' })
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value))
  }, [value])
  const t = text.trim()
  const looksOff = !!t && !looksLikeYouTubeKey(t)
  const runCheck = async () => {
    buzz('light')
    setCheck({ state: 'busy' })
    const { checkYouTubeKey } = await import('../lib/videos/search')
    const msg = await checkYouTubeKey(t)
    if (msg) {
      buzz('warning')
      setCheck({ state: 'bad', msg })
    } else {
      buzz('success')
      setCheck({ state: 'ok' })
    }
  }
  return (
    <div className="set-row stack">
      <RowHead tint={TINT.video} icon={<MonitorPlay size={18} />} title="YouTube videos in the browser" sub={t ? 'Watch it made searches YouTube' : 'Optional: a YouTube Data API key'} />
      <label className={`field set-field ${looksOff || check.state === 'bad' ? 'bad' : ''}`}>
        <input
          value={text}
          type={shown ? 'text' : 'password'}
          onChange={(e) => {
            setText(e.target.value)
            setCheck({ state: 'idle' })
            setYouTubeKey(e.target.value)
          }}
          placeholder="AIza..."
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          aria-label="YouTube Data API key"
        />
        {check.state === 'ok' && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="set-field-ok">
            <Check size={16} strokeWidth={3} />
          </motion.span>
        )}
        <button type="button" className="icon-btn set-field-btn" onClick={() => setShown((v) => !v)} aria-label={shown ? 'Hide key' : 'Show key'}>
          {shown ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </label>
      {t && !looksOff && (
        <button type="button" className="btn btn-soft set-check" onClick={runCheck} disabled={check.state === 'busy'}>
          {check.state === 'busy' ? <Spinner /> : <Check size={16} />}
          {check.state === 'busy' ? 'Checking' : check.state === 'ok' ? 'Key works' : 'Check key'}
        </button>
      )}
      <p className="set-help">
        {looksOff
          ? 'YouTube keys start with AIza'
          : check.state === 'bad'
            ? check.msg
            : 'In a browser, YouTube only answers searches made with a key (free from Google Cloud, with the YouTube Data API turned on). The Android app doesn’t need one. It is never put in backups.'}
      </p>
    </div>
  )
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="set-stat">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.b key={n} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 34 }}>
          {n}
        </motion.b>
      </AnimatePresence>
      <span>{label}</span>
    </div>
  )
}

function Spinner() {
  return (
    <motion.span style={{ display: 'grid' }} animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.8, ease: 'linear' }}>
      <LoaderCircle size={18} />
    </motion.span>
  )
}

function AppIcon() {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="set-appicon fallback">
        <ChefHat size={30} strokeWidth={2} />
      </span>
    )
  }
  return <img className="set-appicon" src={ICON_SRC} alt="" width={60} height={60} onError={() => setFailed(true)} />
}

function ChoiceButton({ icon, title, sub, onClick, primary, danger, disabled }: { icon: ReactNode; title: string; sub: string; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <motion.button
      type="button"
      className={`set-choice ${primary ? 'primary' : ''} ${danger ? 'danger' : ''}`}
      whileTap={{ scale: 0.97 }}
      disabled={disabled}
      onClick={() => {
        buzz('medium')
        onClick()
      }}
    >
      <span className="set-choice-icon">{icon}</span>
      <span className="set-choice-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
    </motion.button>
  )
}

function ConfirmSheet({
  open, onClose, title, body, confirmLabel, icon, danger, onConfirm, onBackup,
}: {
  open: boolean
  onClose: () => void
  title: string
  body: string
  confirmLabel: string
  icon: ReactNode
  danger?: boolean
  onConfirm: () => void
  onBackup?: () => void
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="set-confirm">
        <p className="muted">{body}</p>
        <motion.button
          type="button"
          className={`btn btn-block ${danger ? 'set-danger' : 'btn-primary'}`}
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            buzz(danger ? 'warning' : 'medium')
            onConfirm()
          }}
        >
          {icon} {confirmLabel}
        </motion.button>
        {onBackup && (
          <button
            type="button"
            className="btn btn-soft btn-block"
            onClick={() => {
              onClose()
              onBackup()
            }}
          >
            <Download size={18} /> Back up first
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-block" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  )
}

function ManualBackup({ json }: { json: string }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const size = useMemo(() => fmtBytes(new Blob([json]).size), [json])
  const selectAll = async () => {
    const el = area.current
    if (!el) return
    el.focus()
    el.select()
    buzz('selection')
    if (await copyText(json)) toast({ text: 'Backup copied', icon: 'check' })
  }
  return (
    <div className="set-manual">
      <p className="muted">
        This preview can’t download files or use the clipboard. Select the text below, copy it and save it as a <b>.json</b> file ({size}).
      </p>
      <textarea ref={area} className="textarea set-json" readOnly value={json} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn btn-primary btn-block" onClick={() => void selectAll()}>
        Select all
      </button>
    </div>
  )
}
