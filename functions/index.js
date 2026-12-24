// Igloo Eats Cloud Functions: Android notifications (src/lib/cloud/push in the app).
//
//   chats/{chatId}/messages/{id} created        -> the other person: "Ben: see you at 6" / "Ben sent you a recipe" /
//                                                  "Ben shared a cookbook with you" (once: a cookbook's recipes travel
//                                                  as shares that write no messages, so they notify nobody)
//   threads/{threadId}/comments/{id} created    -> everyone else in the recipe's comment thread
//   householdInvites/{id} created               -> the person invited: "Chris invited you to Our kitchen" (as a message)
//   households/{hid}/activity/{id} created      -> the household's other members: "Karen added 5 items to the list",
//                                                  "Chris planned Tacos for Tuesday" (one batch from their phone), then
//                                                  the batch is deleted
//   households/{hid} deleted (the last one left) -> what was under it goes too: its plan, list, recipes, invitations
//
// Each recipient's phones are at users/{uid}/devices/{id} ({ token, prefs }). Nothing is sent to someone who has
// blocked the sender, and tokens Android reports as gone are deleted. Deployed by .github/workflows/firebase.yml.
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { setGlobalOptions } from 'firebase-functions/v2'
import { onDocumentCreated, onDocumentDeleted } from 'firebase-functions/v2/firestore'
import { logger } from 'firebase-functions'
import { forComment, forHouseholdActivity, forHouseholdInvite, forMessage, isDeadToken, tokensFor } from './notify.js'

initializeApp()
setGlobalOptions({ maxInstances: 5, memory: '256MiB' })

const db = getFirestore()

async function profile(uid) {
  const snap = await db.doc(`users/${uid}`).get()
  return snap.exists ? snap.data() : null
}

async function blocked(owner, other) {
  return (await db.doc(`blocks/${owner}/users/${other}`).get()).exists
}

/** Sends one notification to each recipient's phones that want this kind. */
async function deliver(n, from) {
  for (const uid of n.to) {
    if (uid === from || (await blocked(uid, from))) continue
    const devices = await db.collection(`users/${uid}/devices`).get()
    const docs = devices.docs.map((d) => ({ ref: d.ref, ...d.data() }))
    const tokens = tokensFor(docs, n.kind)
    if (!tokens.length) continue
    // Local emulators: say what would go out instead of calling Firebase Cloud Messaging.
    if (process.env.FUNCTIONS_EMULATOR === 'true') {
      logger.info('would notify', { uid, tokens, title: n.title, body: n.body, data: n.data, channel: n.kind })
      continue
    }
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title: n.title, body: n.body },
      data: n.data,
      android: {
        priority: 'high',
        notification: { channelId: n.kind, tag: n.tag, icon: 'ic_stat_igloo', color: '#8B5CF6' },
      },
    })
    const dead = []
    res.responses.forEach((r, i) => {
      if (!r.success && isDeadToken(r.error?.code)) dead.push(tokens[i])
    })
    await Promise.all(docs.filter((d) => dead.includes(d.token)).map((d) => d.ref.delete()))
    logger.info('notified', { kind: n.kind, sent: res.successCount, failed: res.failureCount, removed: dead.length })
  }
}

export const notifyMessage = onDocumentCreated('chats/{chatId}/messages/{messageId}', async (event) => {
  const msg = event.data?.data()
  if (!msg?.from) return
  const chat = (await db.doc(`chats/${event.params.chatId}`).get()).data()
  const n = forMessage(msg, chat, await profile(msg.from))
  if (n) await deliver(n, msg.from)
})

export const notifyComment = onDocumentCreated('threads/{threadId}/comments/{commentId}', async (event) => {
  const comment = event.data?.data()
  if (!comment?.from) return
  const thread = (await db.doc(`threads/${event.params.threadId}`).get()).data()
  const n = forComment(comment, thread, await profile(comment.from), event.params.threadId)
  if (n) await deliver(n, comment.from)
})

export const notifyHouseholdInvite = onDocumentCreated('householdInvites/{inviteId}', async (event) => {
  const invite = event.data?.data()
  if (!invite?.from) return
  const n = forHouseholdInvite(invite, await profile(invite.from))
  if (n) await deliver(n, invite.from)
})

export const notifyHouseholdActivity = onDocumentCreated('households/{hid}/activity/{activityId}', async (event) => {
  const activity = event.data?.data()
  try {
    if (!activity?.by) return
    const household = (await db.doc(`households/${event.params.hid}`).get()).data()
    const n = forHouseholdActivity(activity, household, await profile(activity.by), event.params.hid)
    if (n) await deliver(n, activity.by)
  } finally {
    // Sent (or nothing to send): the batch has done its job.
    await event.data?.ref.delete().catch(() => {})
  }
})

export const cleanupHousehold = onDocumentDeleted('households/{hid}', async (event) => {
  const hid = event.params.hid
  // Only once it is really gone (the last member left): its plan, list, recipes and activity, and its invitations.
  if ((await db.doc(`households/${hid}`).get()).exists) return
  await db.recursiveDelete(db.doc(`households/${hid}`))
  const invites = await db.collection('householdInvites').where('hid', '==', hid).get()
  await Promise.all(invites.docs.map((d) => d.ref.delete()))
  logger.info('household tidied', { hid, invites: invites.size })
})
