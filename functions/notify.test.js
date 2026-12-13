import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clip, forComment, forMessage, isDeadToken, nameOf, recipeCount, tokensFor } from './notify.js'

const chat = { members: ['ana', 'ben'] }

test('a text message tells the other person, under the sender’s name', () => {
  const n = forMessage({ from: 'ben', kind: 'text', text: '  see   you at 6 ' }, chat, { displayName: 'Ben Okafor' })
  assert.deepEqual(n, { to: ['ana'], kind: 'messages', title: 'Ben Okafor', body: 'see you at 6', data: { type: 'chat', uid: 'ben' }, tag: 'chat-ben' })
})

test('a recipe card says what was sent and opens the shared recipe', () => {
  const n = forMessage({ from: 'ben', kind: 'recipe', text: 'try this!', share: { id: 's1', title: 'Birria tacos' } }, chat, { handle: 'ben.bakes' })
  assert.equal(n.kind, 'recipes')
  assert.equal(n.title, '@ben.bakes sent you a recipe')
  assert.equal(n.body, 'Birria tacos: “try this!”')
  assert.deepEqual(n.data, { type: 'share', shareId: 's1', uid: 'ben' })
  assert.equal(forMessage({ from: 'ben', kind: 'recipe', text: '', share: { id: 's1', title: 'Pie' } }, chat, null).body, 'Pie')
})

test('a cookbook notifies once, says what it is and opens its preview', () => {
  const msg = { from: 'ana', kind: 'cookbook', text: '', cookbook: { id: 'cb1', name: 'Weeknight', color: '#f08a24', icon: 'Zap', count: 12, covers: [] } }
  const n = forMessage(msg, chat, { displayName: 'Ana' })
  assert.deepEqual(n, {
    to: ['ben'],
    kind: 'recipes',
    title: 'Ana shared a cookbook with you',
    body: 'Weeknight · 12 recipes',
    data: { type: 'cookbook', id: 'cb1', uid: 'ana' },
    tag: 'chat-ana',
  })
  // with a note, one recipe, no name, or no id to open
  assert.equal(forMessage({ ...msg, text: 'our usuals' }, chat, null).body, 'Weeknight · 12 recipes: “our usuals”')
  assert.equal(forMessage({ ...msg, cookbook: { ...msg.cookbook, count: 1 } }, chat, null).body, 'Weeknight · 1 recipe')
  assert.equal(forMessage({ ...msg, cookbook: { id: 'cb1' } }, chat, null).body, 'A cookbook')
  assert.deepEqual(forMessage({ ...msg, cookbook: { name: 'Soups', count: 3 } }, chat, null).data, { type: 'chat', uid: 'ana' })
})

test('a cookbook’s name is kept short, and the sender named by handle when that’s all there is', () => {
  const n = forMessage({ from: 'ana', kind: 'cookbook', text: '', cookbook: { id: 'cb1', name: 'x'.repeat(120), count: 3 } }, chat, { handle: 'ana.cooks' })
  assert.equal(n.title, '@ana.cooks shared a cookbook with you')
  assert.equal(n.body, 'x'.repeat(79) + '… · 3 recipes')
})

test('nothing is sent for an empty message or a chat with no one else', () => {
  assert.equal(forMessage({ from: 'ben', kind: 'text', text: '   ' }, chat, null), null)
  assert.equal(forMessage({ from: 'ben', kind: 'text', text: 'hi' }, { members: ['ben'] }, null), null)
})

test('a comment tells everyone in the thread except its writer', () => {
  const n = forComment({ from: 'ana', text: 'Made it, loved it' }, { title: 'Birria tacos', members: ['ben', 'ana', 'cy'] }, { displayName: 'Ana' }, 'ben_r1')
  assert.deepEqual(n.to, ['ben', 'cy'])
  assert.equal(n.title, 'Ana commented on Birria tacos')
  assert.deepEqual(n.data, { type: 'comment', threadId: 'ben_r1' })
})

test('phones that turned a kind off are skipped, and each token once', () => {
  const devices = [{ token: 'a', prefs: { messages: true } }, { token: 'b', prefs: { messages: false } }, { token: 'a' }, { token: '' }, { token: 'c' }]
  assert.deepEqual(tokensFor(devices, 'messages'), ['a', 'c'])
  assert.deepEqual(tokensFor(devices, 'comments'), ['a', 'b', 'c'])
})

test('helpers', () => {
  assert.equal(nameOf(null), 'A friend')
  assert.equal(recipeCount(2), '2 recipes')
  assert.equal(recipeCount(0), null)
  assert.equal(recipeCount('3'), null)
  assert.equal(clip('x'.repeat(200)).length, 180)
  assert.ok(isDeadToken('messaging/registration-token-not-registered'))
  assert.ok(!isDeadToken('messaging/internal-error'))
})
