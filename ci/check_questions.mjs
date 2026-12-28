// Separate from the live weather tool. Only the pinned Chat UI handles the
// elicitation POST. This process seeds its input and reads back its decision.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { setTimeout as pause } from 'node:timers/promises'

const [stage, sourceId] = process.argv.slice(2)
assert.ok(['seed', 'prepared', 'resolved'].includes(stage))
const origin = 'http://127.0.0.1:5199'
const model = 'HuggingFaceTB/SmolLM2-135M-Instruct'
const { PUBLIC_ORIGIN, HOST, PORT, MONGODB_URL, MONGODB_DB_NAME, NONA_CHAT_COOKIE } = process.env
assert.ok(PUBLIC_ORIGIN === origin && HOST === '127.0.0.1' && PORT === '5199')
assert.ok(MONGODB_URL === 'mongodb://127.0.0.1:8790' && MONGODB_DB_NAME === 'nona_chat_ci')
assert.ok(/^hf-chat=[0-9a-f-]{36}$/.test(NONA_CHAT_COOKIE))
const require = createRequire(new URL('../out/chat-ui/package.json', import.meta.url))
const { MongoClient, ObjectId } = require('mongodb')
const client = new MongoClient(MONGODB_URL, { directConnection: true, serverSelectionTimeoutMS: 5000 })
const db = client.db(MONGODB_DB_NAME)
const chats = db.collection('conversations')
const questions = db.collection('mcpElicitations')

async function api(path, body) {
  const response = await fetch(origin + path, {
    headers: { Cookie: NONA_CHAT_COOKIE, Origin: origin, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(5000), redirect: 'error',
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  })
  assert.ok(response.ok, stage + ' HTTP ' + response.status)
  const data = await response.json()
  return body ? data : data.json
}

async function history() {
  const page = await api('/api/v2/conversations?p=0')
  assert.equal(page.hasMore, false)
  return page.conversations.map(row => row._id)
}

function form(id, elicitationId) {
  return { elicitationId, server: 'Weather', mode: 'form', message: 'Choose a city ' + id,
    fields: [{ kind: 'string', name: 'city', title: 'City', required: true }] }
}

async function seed() {
  assert.deepEqual(await history(), [])
  const { conversationId: id } = await api('/conversation', { model, preprompt: 'Ask about the weather.' })
  assert.match(id, /^[0-9a-f]{24}$/)
  assert.deepEqual(await history(), [id])
  const conversationId = new ObjectId(id)
  const filter = { _id: conversationId, model, messages: { $size: 1 },
    sessionId: { $exists: true }, userId: { $exists: false } }
  const chat = await chats.findOne(filter)
  const [root] = chat.messages
  assert.equal(root.from, 'system')
  assert.equal(root.id, chat.rootMessageId)
  const now = new Date()
  const dates = { createdAt: now, updatedAt: now }
  const expiresAt = new Date(now.getTime() + 300000)
  const elicitationId = randomUUID()
  const request = form(id, elicitationId)
  const user = { ...dates, id: randomUUID(), from: 'user', content: 'Select a weather station.',
    ancestors: [root.id], children: [randomUUID()] }
  const reply = { ...dates, id: user.children[0], from: 'assistant', content: 'Weather station ' + id,
    ancestors: [root.id, user.id], children: [], updates: [
      { type: 'elicitation', subtype: 'request', request, expiresAt: expiresAt.getTime() },
      { type: 'turnState', state: 'awaiting_input', serverNow: now.getTime() }
    ] }
  // Match src/lib/server/mcp/elicitation.ts at d5bc26d. A blocking prompt
  // has no pending continuation. Its answer must not start a generation.
  await questions.insertOne({ ...dates, _id: new ObjectId(), conversationId, elicitationId,
    status: 'pending', request, expiresAt })
  const messages = [{ ...root, children: [user.id] }, user, reply]
  const write = await chats.updateOne({ ...filter, rootMessageId: root.id },
    { $set: { messages, title: 'Weather survey', updatedAt: now } })
  assert.equal(write.modifiedCount, 1)
  return id
}

async function verify(id) {
  assert.match(id, /^[0-9a-f]{24}$/)
  assert.deepEqual(await history(), [id])
  const chat = await api('/api/v2/conversations/' + id)
  assert.ok(chat.id === id && !chat.shared && chat.model === model && chat.title === 'Weather survey')
  assert.equal(chat.messages.length, 3)
  const fresh = 'Station refreshed ' + id
  assert.equal(chat.messages[1].content, stage === 'resolved' ? fresh : 'Select a weather station.')
  const reply = chat.messages[2]
  assert.equal(reply.from, 'assistant')
  assert.equal(reply.content, 'Weather station ' + id)
  const event = reply.updates.find(u => u.type === 'elicitation' && u.subtype === 'request')
  const { elicitationId } = event.request
  assert.deepEqual(event.request, form(id, elicitationId))
  const conversationId = new ObjectId(id)
  const filter = { conversationId, elicitationId }
  assert.equal(await questions.countDocuments({ conversationId }), 1)
  let row = await questions.findOne(filter)
  const deadline = Date.now() + 10000
  while (stage === 'resolved' && row?.status === 'pending' && Date.now() < deadline) {
    await pause(150)
    row = await questions.findOne(filter)
  }
  assert.deepEqual(row.request, event.request)
  assert.equal(row.expiresAt.getTime(), event.expiresAt)
  assert.ok(!row.pending && !row.resume)
  if (stage === 'resolved') {
    assert.equal(row.status, 'resolved')
    assert.equal(row.action, 'accept')
    assert.equal(row.resolution, 'user')
    assert.deepEqual(row.content, { city: 'Paris ' + id })
    assert.ok(row.resolvedAt instanceof Date && row.resolvedAt >= row.createdAt && row.resolvedAt < row.expiresAt)
  } else {
    assert.equal(row.status, 'pending')
    assert.ok(!row.action && !row.resolution && !row.content && !row.resolvedAt && row.expiresAt > new Date())
    if (stage === 'prepared') {
      // Change an earlier message only after the form is open. The client
      // must process a successful receipt and read the conversation again
      // to display this marker. Closing the question alone cannot pass.
      const write = await chats.updateOne({ _id: conversationId, 'messages.1.id': chat.messages[1].id,
        'messages.1.content': 'Select a weather station.' }, { $set: { 'messages.1.content': fresh } })
      assert.equal(write.modifiedCount, 1)
    }
  }
  assert.equal(await db.collection('generations').countDocuments({ conversationId }), 0)
}

try {
  const id = stage === 'seed' ? await seed() : sourceId
  await verify(id)
  console.log(stage === 'seed' ? id : 'PASS Chat UI elicitation ' + stage)
} finally {
  await client.close()
}
