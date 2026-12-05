import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowUpRight, Check, ClipboardPaste, Copy, ExternalLink, ListOrdered, LoaderCircle, Minus, Plus, RefreshCw, Search,
  ShoppingCart, Trash2, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { GroceryItem } from '../types'
import { Sheet } from './Sheet'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { AISLE_ORDER, formatQuantity, unitLabel } from '../lib/parse'
import { buzz } from '../lib/haptics'
import { useBackHandler } from '../lib/back'
import { openExternal, share } from '../lib/platform'
import { plural } from '../lib/format'
import {
  MAX_QTY, WalmartLinkError, cartUrl, linksIn, matchKey, resolveWalmartLink, searchUrl, useWalmart,
  type WalmartMatch, type WalmartProduct,
} from '../lib/walmart'
import './WalmartSheet.css'

/* ------------------------------------------------------------------------------------------------
 * Send to Walmart: match each shopping-list line to a Walmart product once, then put every matched
 * product in the user's own Walmart cart with one link. Open state lives in useWalmart, so a product
 * shared back from Walmart (main.tsx -> receiveWalmartShare) can open the sheet from anywhere.
 * ---------------------------------------------------------------------------------------------- */

const COLLAPSE = {
  height: { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
  opacity: { duration: 0.2 },
} as const

/** One product to buy: shopping-list lines that share a groceryKey ("2 cloves garlic" + "1 tsp garlic"). */
interface Line {
  key: string
  /** what to search for and match by: "chicken thighs" */
  name: string
  /** as on the list: "2 lb chicken thighs" */
  label: string
}

function amount(g: GroceryItem): string | null {
  if (g.quantity == null) return g.unit ? unitLabel(g.unit, null) : null
  const u = g.unit ? unitLabel(g.unit, g.quantity) : ''
  return u ? `${formatQuantity(g.quantity)} ${u}` : formatQuantity(g.quantity)
}

/** Unchecked lines, merged by match key, in aisle order (the order of the shopping list). */
function linesOf(groceries: GroceryItem[]): Line[] {
  const rank = new Map(AISLE_ORDER.map((a, i) => [a, i]))
  const items = groceries
    .filter((g) => !g.checked)
    .map((g, i) => ({ g, i }))
    .sort((a, b) => (rank.get(a.g.aisle) ?? 99) - (rank.get(b.g.aisle) ?? 99) || a.i - b.i)
  const byKey = new Map<string, Line>()
  for (const { g } of items) {
    const key = matchKey(g.name)
    const q = amount(g)
    const text = q ? `${q} ${g.name}` : g.name
    const hit = byKey.get(key)
    if (hit) hit.label += ` + ${text}`
    else byKey.set(key, { key, name: g.name, label: text })
  }
  return [...byKey.values()]
}

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast({ text: done, icon: 'check' })
    return
  } catch {
    /* no clipboard access here: the share sheet copies instead */
  }
  const res = await share({ url: text })
  if (res === 'copied') toast({ text: done, icon: 'check' })
}

export function WalmartSheet() {
  const open = useWalmart((s) => s.open)
  const close = () => useWalmart.getState().setOpen(false)
  return (
    <Sheet open={open} onClose={close} title="Send to Walmart" className="wm-sheet">
      <WalmartBody />
    </Sheet>
  )
}

function WalmartBody() {
  const groceries = useData((s) => s.groceries)
  const matches = useWalmart((s) => s.matches)
  const pick = useWalmart((s) => s.pick)
  const incoming = useWalmart((s) => s.incoming)
  const fresh = useWalmart((s) => s.fresh)

  useEffect(() => {
    void useWalmart.getState().hydrate()
  }, [])

  const lines = useMemo(() => linesOf(groceries), [groceries])
  const matched = lines.filter((l) => matches[l.key])
  const todo = lines.filter((l) => !matches[l.key])
  const anyMatches = Object.keys(matches).length > 0

  // The paste field belongs to one line's current match: once a product lands there (pasted, or shared back from
  // Walmart), the field is done and goes away.
  const [paste, setPaste] = useState<{ key: string; itemId?: string } | null>(null)
  const pasteFor = paste && matches[paste.key]?.itemId === paste.itemId ? paste.key : null
  const setPasteFor = (key: string | null) => setPaste(key ? { key, itemId: matches[key]?.itemId } : null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  /** one product page at a time, for when the cart link doesn't fill the cart */
  const [steps, setSteps] = useState(false)
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const [sent, setSent] = useState(false)

  useBackHandler(!!pasteFor, () => setPasteFor(null))
  useBackHandler(!!menuFor, () => setMenuFor(null))
  useBackHandler(steps, () => setSteps(false))

  // A match that just landed flashes for a moment.
  useEffect(() => {
    if (!fresh) return
    const t = setTimeout(() => useWalmart.setState({ fresh: null }), 2400)
    return () => clearTimeout(t)
  }, [fresh])

  const find = (line: Line) => {
    buzz('light')
    useWalmart.getState().startPick(line.name)
    setPasteFor(null)
    setMenuFor(null)
    if (!openExternal(searchUrl(line.name))) {
      toast({ text: "Couldn't open Walmart from here. Search there, then paste the product's link.", icon: 'info' }, 5000)
      setPasteFor(line.key)
    }
  }

  const openPaste = (line: Line) => {
    buzz('selection')
    setMenuFor(null)
    setPasteFor(pasteFor === line.key ? null : line.key)
  }

  const remove = (line: Line) => {
    const m = useWalmart.getState().matches[line.key]
    if (!m) return
    const undo = useWalmart.getState().unmatch(line.name)
    setMenuFor(null)
    buzz('warning')
    toast({ text: `Forgot the product for ${line.name}`, icon: 'trash', action: { label: 'Undo', run: undo } })
  }

  const cartLines = matched.map((l) => matches[l.key]).filter(Boolean)
  const url = cartUrl(cartLines.map((m) => ({ itemId: m.itemId, qty: m.qty })))

  const send = () => {
    if (!url) return
    buzz('medium')
    if (openExternal(url)) {
      setSent(true)
      toast({ text: `Opening Walmart with ${plural(cartLines.length, 'item')}`, icon: 'cart' })
    } else {
      void copyText(url, 'Cart link copied. Paste it into your browser.')
    }
  }

  const nextStep = matched.find((l) => !opened.has(l.key))
  const openNext = () => {
    if (!nextStep) {
      buzz('success')
      setSteps(false)
      setOpened(new Set())
      return
    }
    buzz('light')
    openExternal(matches[nextStep.key].url)
    setOpened((s) => new Set(s).add(nextStep.key))
  }

  const assign = (line: Line, product: WalmartProduct) => {
    useWalmart.getState().match(line.name, product)
    useWalmart.getState().setIncoming(null)
    buzz('success')
    toast({ text: `Matched ${line.name}`, icon: 'check' })
  }

  const addIncoming = (product: WalmartProduct) => {
    // "Great Value Unsalted Butter Sticks, 16 oz" -> a list line "Great Value Unsalted Butter Sticks"
    const name = product.title.split(/[,(|]/)[0].trim() || product.title
    const ids = new Set(useData.getState().addGroceryText(name))
    const g = useData.getState().groceries.find((x) => ids.has(x.id))
    if (!g) return
    assign({ key: matchKey(g.name), name: g.name, label: g.name }, product)
  }

  if (!lines.length && !incoming) {
    return (
      <div className="empty wm-empty">
        <div className="art">
          <ShoppingCart size={34} strokeWidth={2} />
        </div>
        <h3>Nothing left to buy</h3>
        <p>Add things to your shopping list, then send them to your Walmart cart from here.</p>
      </div>
    )
  }

  return (
    <div className="wm">
      <AnimatePresence initial={false}>
        {incoming && (
          <motion.div key="incoming" className="wm-collapse" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={COLLAPSE}>
            <Incoming product={incoming} lines={[...todo, ...matched]} onAssign={assign} onAdd={addIncoming} />
          </motion.div>
        )}
      </AnimatePresence>

      {!anyMatches && !incoming && <Intro />}

      {matched.length > 0 && (
        <section className="wm-section">
          <h3 className="wm-head">
            {steps ? 'Open each product' : 'Ready for your cart'}
            <span className="wm-n">{matched.length}</span>
          </h3>
          <div className="wm-card">
            <AnimatePresence initial={false}>
              {matched.map((l) => (
                <motion.div key={l.key} className="wm-item" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={COLLAPSE}>
                  <MatchedRow
                    line={l}
                    match={matches[l.key]}
                    fresh={fresh === l.key}
                    waiting={pick?.key === l.key}
                    opened={steps && opened.has(l.key)}
                    menu={menuFor === l.key}
                    onMenu={() => {
                      buzz('selection')
                      setPasteFor(null)
                      setMenuFor((k) => (k === l.key ? null : l.key))
                    }}
                    onFind={() => find(l)}
                    onPaste={() => openPaste(l)}
                    onView={() => {
                      buzz('light')
                      openExternal(matches[l.key].url)
                    }}
                    onRemove={() => remove(l)}
                  />
                  {pasteFor === l.key && <PasteField line={l} onClose={() => setPasteFor(null)} />}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </section>
      )}

      {todo.length > 0 && (
        <section className="wm-section">
          <h3 className="wm-head">
            Not matched yet
            <span className="wm-n">{todo.length}</span>
          </h3>
          <div className="wm-card">
            <AnimatePresence initial={false}>
              {todo.map((l) => (
                <motion.div key={l.key} className="wm-item" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={COLLAPSE}>
                  <TodoRow line={l} waiting={pick?.key === l.key} pasting={pasteFor === l.key} onFind={() => find(l)} onPaste={() => openPaste(l)} />
                  {pasteFor === l.key && <PasteField line={l} onClose={() => setPasteFor(null)} />}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          {anyMatches && <p className="wm-tip faint">In Walmart, share the product to Igloo Eats, or copy its link and tap Paste link.</p>}
        </section>
      )}

      <div className="wm-foot">
        {steps ? (
          <>
            <button type="button" className="btn btn-primary btn-block wm-go" onClick={openNext}>
              {nextStep ? <ExternalLink size={19} strokeWidth={2.4} /> : <Check size={19} strokeWidth={2.8} />}
              <span className="wm-go-text">{nextStep ? `Open ${matches[nextStep.key].title}` : 'Done'}</span>
            </button>
            <p className="wm-caption">
              {nextStep
                ? `${opened.size + 1} of ${matched.length}: add it to your cart in Walmart, then come back for the next one.`
                : 'Every product has been opened.'}
            </p>
            <div className="wm-links">
              <button type="button" className="wm-link" onClick={() => { buzz('selection'); setSteps(false) }}>
                <X size={15} strokeWidth={2.6} /> Back to the cart link
              </button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary btn-block wm-go" disabled={!url} onClick={send}>
              <ShoppingCart size={19} strokeWidth={2.4} />
              <span className="wm-go-text">{url ? `Add ${plural(cartLines.length, 'item')} to Walmart cart` : 'Add items to Walmart cart'}</span>
            </button>
            <p className="wm-caption">
              {!url
                ? 'Match an item to a Walmart product to start.'
                : sent
                  ? "Cart didn't fill up? Open the products one at a time instead."
                  : todo.length
                    ? `${plural(todo.length, 'item')} not matched yet will be left out. You check out in Walmart as usual.`
                    : 'Opens Walmart, where you’re signed in. You check out there as usual.'}
            </p>
            {url && (
              <div className="wm-links">
                <button type="button" className={`wm-link ${sent ? 'on' : ''}`} onClick={() => { buzz('selection'); setOpened(new Set()); setSteps(true) }}>
                  <ListOrdered size={15} strokeWidth={2.6} /> One at a time
                </button>
                <button type="button" className="wm-link" onClick={() => { buzz('selection'); void copyText(url, 'Cart link copied') }}>
                  <Copy size={15} strokeWidth={2.6} /> Copy cart link
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Intro() {
  return (
    <div className="wm-intro">
      <span className="wm-intro-art">
        <ShoppingCart size={22} strokeWidth={2.4} />
      </span>
      <div>
        <h3 className="display">Pick each product once</h3>
        <ol>
          <li>
            <b>Find on Walmart</b> opens a search. Choose the product you buy.
          </li>
          <li>
            Tap <b>Share</b> on it and pick Igloo Eats, or copy its link and tap <b>Paste link</b>.
          </li>
          <li>It’s remembered, so next time your list goes to your cart in one tap.</li>
        </ol>
      </div>
    </div>
  )
}

function TodoRow({ line, waiting, pasting, onFind, onPaste }: { line: Line; waiting: boolean; pasting: boolean; onFind: () => void; onPaste: () => void }) {
  return (
    <div className={`wm-row wm-todo ${waiting ? 'waiting' : ''}`}>
      <div className="wm-row-top">
        <span className="wm-ico">
          <Search size={15} strokeWidth={2.6} />
        </span>
        <span className="wm-text">
          <span className="wm-name">{line.label}</span>
          {waiting && <span className="wm-sub wm-wait">Waiting for a product from Walmart…</span>}
        </span>
      </div>
      <div className="wm-acts">
        <button type="button" className="wm-pill wm-pill-find" onClick={onFind} aria-label={`Find ${line.name} on Walmart`}>
          <ArrowUpRight size={16} strokeWidth={2.6} /> Find on Walmart
        </button>
        <button type="button" className={`wm-pill ${waiting || pasting ? 'lit' : ''}`} onClick={onPaste} aria-expanded={pasting} aria-label={`Paste a Walmart link for ${line.name}`}>
          <ClipboardPaste size={16} strokeWidth={2.4} /> Paste link
        </button>
      </div>
    </div>
  )
}

function MatchedRow({
  line,
  match: m,
  fresh,
  waiting,
  opened,
  menu,
  onMenu,
  onFind,
  onPaste,
  onView,
  onRemove,
}: {
  line: Line
  match: WalmartMatch
  fresh: boolean
  waiting: boolean
  opened: boolean
  menu: boolean
  onMenu: () => void
  onFind: () => void
  onPaste: () => void
  onView: () => void
  onRemove: () => void
}) {
  const setQty = (q: number) => {
    buzz('selection')
    useWalmart.getState().setQty(line.name, q)
  }
  return (
    <div className={`wm-row wm-matched ${fresh ? 'fresh' : ''}`}>
      <div className="wm-row-top">
        <span className={`wm-ico ok ${opened ? 'opened' : ''}`}>
          {opened ? <ExternalLink size={14} strokeWidth={2.6} /> : <Check size={15} strokeWidth={3} />}
        </span>
        <button type="button" className="wm-text wm-text-btn" aria-expanded={menu} onClick={onMenu}>
          <span className="wm-title">{m.title}</span>
          <span className="wm-sub">{waiting ? 'Waiting for a new product from Walmart…' : `for ${line.label}`}</span>
        </button>
        <div className="stepper wm-stepper" aria-label={`Quantity of ${m.title}`}>
          <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="One fewer" disabled={m.qty <= 1} onClick={() => setQty(m.qty - 1)}>
            <Minus size={16} strokeWidth={2.6} />
          </motion.button>
          <div className="stepper-val">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={m.qty} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 34 }}>
                {m.qty}
              </motion.span>
            </AnimatePresence>
          </div>
          <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="One more" disabled={m.qty >= MAX_QTY} onClick={() => setQty(m.qty + 1)}>
            <Plus size={16} strokeWidth={2.6} />
          </motion.button>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {menu && (
          <motion.div key="acts" className="wm-collapse" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={COLLAPSE}>
            <div className="wm-acts">
              <button type="button" className="wm-pill" onClick={onFind}>
                <RefreshCw size={15} strokeWidth={2.4} /> Change
              </button>
              <button type="button" className="wm-pill" onClick={onPaste}>
                <ClipboardPaste size={15} strokeWidth={2.4} /> Paste
              </button>
              <button type="button" className="wm-pill" onClick={onView}>
                <ExternalLink size={15} strokeWidth={2.4} /> View
              </button>
              <button type="button" className="wm-pill wm-pill-danger" onClick={onRemove} aria-label={`Forget the product for ${line.name}`}>
                <Trash2 size={15} strokeWidth={2.4} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Inline field for a copied product link. Tries the clipboard first; a pasted Walmart link saves by itself. */
function PasteField({ line, onClose }: { line: Line; onClose: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tried = useRef('')

  const submit = async (value: string) => {
    const v = value.trim()
    if (!v || busy || v === tried.current) return
    tried.current = v
    setBusy(true)
    setError(null)
    try {
      const product = await resolveWalmartLink(v)
      useWalmart.getState().match(line.name, product)
      buzz('success')
      toast({ text: `Matched ${line.name}`, icon: 'check' })
      onClose()
    } catch (err) {
      buzz('error')
      setError(err instanceof WalmartLinkError ? err.message : "Couldn't read that link.")
    } finally {
      setBusy(false)
    }
  }

  // A copied link is right there on the clipboard more often than not (refused quietly in the Android WebView).
  useEffect(() => {
    let alive = true
    void navigator.clipboard
      ?.readText?.()
      .then((clip) => {
        if (!alive || !clip || !linksIn(clip).length || !/walmart|walmrt/i.test(clip)) return
        setText(clip.trim())
        void submit(clip)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <motion.div className="wm-paste" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} transition={COLLAPSE}>
      <form
        className="field wm-paste-field"
        onSubmit={(e) => {
          e.preventDefault()
          tried.current = ''
          void submit(text)
        }}
      >
        {busy ? <LoaderCircle className="wm-spin" size={18} strokeWidth={2.6} /> : <ClipboardPaste size={18} strokeWidth={2.4} />}
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
            // A whole link arriving at once is a paste: no need to tap anything.
            if (e.target.value.length - text.length > 8 && linksIn(e.target.value).length) void submit(e.target.value)
          }}
          placeholder="Paste the product's link"
          inputMode="url"
          enterKeyHint="done"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus
          aria-label={`Walmart link for ${line.name}`}
        />
        <button type="button" className="wm-paste-x" aria-label="Close" onClick={onClose}>
          <X size={18} strokeWidth={2.4} />
        </button>
      </form>
      <AnimatePresence initial={false}>
        {error && (
          <motion.p key={error} className="wm-error" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
            {error}
          </motion.p>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

function Incoming({
  product,
  lines,
  onAssign,
  onAdd,
}: {
  product: WalmartProduct
  lines: Line[]
  onAssign: (line: Line, product: WalmartProduct) => void
  onAdd: (product: WalmartProduct) => void
}) {
  return (
    <div className="wm-incoming holo-ring">
      <p className="kicker">From Walmart</p>
      <p className="wm-incoming-title display">{product.title}</p>
      <p className="wm-incoming-q muted">{lines.length ? 'Which item on your list is this for?' : 'Your list is empty. Add it as a new item?'}</p>
      {lines.length > 0 && (
        <div className="wm-assign">
          {lines.map((l) => (
            <button key={l.key} type="button" className="chip" onClick={() => onAssign(l, product)}>
              {l.name}
            </button>
          ))}
        </div>
      )}
      <div className="wm-incoming-acts">
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            buzz('selection')
            useWalmart.getState().setIncoming(null)
          }}
        >
          Dismiss
        </button>
        <button type="button" className="btn btn-soft" onClick={() => onAdd(product)}>
          <Plus size={17} strokeWidth={2.6} /> Add as new item
        </button>
      </div>
    </div>
  )
}
