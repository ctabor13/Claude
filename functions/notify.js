// What a notification says, and who gets it: plain functions (no Firebase), tested in notify.test.js.

/** Characters of a message or comment shown in a notification. */
export const BODY_MAX = 180

export function clip(text, max = BODY_MAX) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

/** "Ben Okafor", "@ben.bakes", or "A friend". */
export function nameOf(profile) {
  const name = typeof profile?.displayName === 'string' ? profile.displayName.trim() : ''
  if (name) return name
  const handle = typeof profile?.handle === 'string' ? profile.handle.trim() : ''
  return handle ? '@' + handle : 'A friend'
}

/** "1 recipe", "12 recipes"; null for a count that isn't one. */
export function recipeCount(n) {
  return Number.isInteger(n) && n > 0 ? `${n} ${n === 1 ? 'recipe' : 'recipes'}` : null
}

/**
 * A chat message: the notification for the other member. Null when there is nobody to tell. A cookbook is one card
 * (its recipes travel as shares with no messages of their own), so it notifies once.
 */
export function forMessage(msg, chat, sender) {
  const members = Array.isArray(chat?.members) ? chat.members : []
  const to = members.find((m) => m !== msg?.from)
  if (!msg?.from || !to) return null
  const name = nameOf(sender)
  if (msg.kind === 'cookbook') {
    const cb = msg.cookbook ?? {}
    const count = recipeCount(cb.count)
    const what = clip(cb.name || 'A cookbook', 80) + (count ? ` · ${count}` : '')
    const note = clip(msg.text, 120)
    return {
      to: [to],
      kind: 'recipes',
      title: `${name} shared a cookbook with you`,
      body: note ? `${what}: “${note}”` : what,
      data: typeof cb.id === 'string' && cb.id ? { type: 'cookbook', id: cb.id, uid: String(msg.from) } : { type: 'chat', uid: String(msg.from) },
      tag: `chat-${msg.from}`,
    }
  }
  if (msg.kind === 'recipe') {
    const title = clip(msg.share?.title || 'a recipe', 80)
    const note = clip(msg.text, 120)
    return {
      to: [to],
      kind: 'recipes',
      title: `${name} sent you a recipe`,
      body: note ? `${title}: “${note}”` : title,
      data: msg.share?.id ? { type: 'share', shareId: String(msg.share.id), uid: String(msg.from) } : { type: 'chat', uid: String(msg.from) },
      tag: `chat-${msg.from}`,
    }
  }
  const body = clip(msg.text)
  if (!body) return null
  return { to: [to], kind: 'messages', title: name, body, data: { type: 'chat', uid: String(msg.from) }, tag: `chat-${msg.from}` }
}

/** A comment on a shared recipe: everyone in its thread but the writer. */
export function forComment(comment, thread, sender, threadId) {
  const members = Array.isArray(thread?.members) ? thread.members : []
  const to = members.filter((m) => m && m !== comment?.from)
  const body = clip(comment?.text)
  if (!comment?.from || !to.length || !body) return null
  return {
    to,
    kind: 'comments',
    title: `${nameOf(sender)} commented on ${clip(thread?.title || 'a recipe', 60)}`,
    body,
    data: { type: 'comment', threadId: String(threadId) },
    tag: `thread-${threadId}`,
  }
}

/**
 * An invitation into a household: the person invited, as a message (it waits in their inbox too). Opens the
 * invitation, to accept or decline it.
 */
export function forHouseholdInvite(invite, sender) {
  const to = typeof invite?.to === 'string' ? invite.to : ''
  if (!invite?.from || !to || to === invite.from || typeof invite.hid !== 'string' || !invite.hid) return null
  const household = clip(invite.name || 'their household', 60)
  return {
    to: [to],
    kind: 'messages',
    title: `${nameOf(sender)} invited you to ${household}`,
    body: 'Share one meal plan and one shopping list. Your recipes stay your own.',
    data: { type: 'household', hid: String(invite.hid), invite: `${invite.hid}_${to}` },
    tag: `household-${invite.hid}`,
  }
}

/** "5 items", "1 item". */
function items(n) {
  return `${n} ${n === 1 ? 'item' : 'items'}`
}

/** "Tacos for Tuesday", "Tacos for Tuesday and Chili for Wednesday", "Tacos for Tuesday and 2 more meals". */
function mealsText(meals, count) {
  const named = (Array.isArray(meals) ? meals : [])
    .filter((m) => m && typeof m.title === 'string' && m.title.trim())
    .map((m) => clip(m.title, 60) + (typeof m.day === 'string' && m.day.trim() ? ` for ${clip(m.day, 24)}` : ''))
  const n = Number.isInteger(count) && count > 0 ? count : named.length
  if (!n) return null
  if (!named.length) return `${n} ${n === 1 ? 'meal' : 'meals'}`
  if (n <= 2 && named.length >= n) return named.slice(0, n).join(' and ')
  const rest = n - 1
  return `${named[0]} and ${rest} more ${rest === 1 ? 'meal' : 'meals'}`
}

/**
 * A batch of what someone added to the household's list and plan (written by their phone after a quiet minute, so a
 * whole shop's worth is one notification): everyone else in the household. "Karen added 5 items to the list",
 * "Chris planned Tacos for Tuesday", or both at once.
 */
export function forHouseholdActivity(activity, household, sender, hid) {
  const members = Array.isArray(household?.members) ? household.members : []
  const from = activity?.by
  const to = members.filter((m) => typeof m === 'string' && m && m !== from)
  if (!from || !to.length || !members.includes(from)) return null
  const n = Number.isInteger(activity.items) && activity.items > 0 ? activity.items : 0
  const meals = mealsText(activity.meals, activity.mealCount)
  const name = nameOf(sender)
  let title
  let body
  if (n && meals) {
    title = name
    body = `Added ${items(n)} to the list and planned ${meals}`
  } else if (n) {
    title = `${name} added ${items(n)} to the list`
    body = clip(household?.name || 'Your household', 60)
  } else if (meals) {
    title = `${name} planned ${meals}`
    body = clip(household?.name || 'Your household', 60)
  } else return null
  return {
    to,
    kind: 'household',
    title: clip(title, 120),
    body: clip(body),
    data: { type: 'household', hid: String(hid), tab: n ? 'groceries' : 'plan' },
    tag: `household-${hid}-${from}`,
  }
}

/** Device documents to tokens, keeping the ones that want this kind. */
export function tokensFor(devices, kind) {
  const out = []
  for (const d of devices) {
    const token = typeof d?.token === 'string' ? d.token : ''
    if (!token || d?.prefs?.[kind] === false || out.includes(token)) continue
    out.push(token)
  }
  return out
}

/** FCM error codes that mean the token will never work again. */
export function isDeadToken(code) {
  return code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument'
}
