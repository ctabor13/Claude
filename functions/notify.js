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
