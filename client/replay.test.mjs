import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createClient } from './api.js'
import { replayMessage, recoverPost, replyStatus, settledReply } from './replay.js'
import { formatTools } from './tool-display.js'

const id = '1234567890abcdef12345678'
const messageId = crypto.randomUUID()
const generationId = crypto.randomUUID()
const message = {
  id: messageId, from: 'assistant', content: 'Saved ', generationId, materializedSeq: 4,
  updates: [{ type: 'turnState', state: 'running' }]
}
const chat = { id, title: 'Test', model: 'local', messages: [message] }
const route = '/chat/conversation/' + id
const stream = route + '/stream?messageId=' + messageId + '&fromSeq='
const update = (seq, data) => 'id: ' + seq + '\nevent: update\ndata: ' + JSON.stringify(data) + '\n\n'
const caughtUp = 'event: caughtUp\ndata:\n\n'
const heartbeat = 'event: heartbeat\ndata: {}\n\n'
const end = 'event: end\ndata: {"status":"completed"}\n\n'
let mode = 'normal', posts = 0, stops = 0, reads = 0, failure
const opens = []
const noDelay = () => 0
const signal = new AbortController().signal
let base

async function serve(req, res) {
  assert.equal(req.headers.cookie, 'session=local')
  assert.equal(req.headers.authorization, undefined)
  if (req.method === 'POST') {
    assert.equal(req.headers.origin, new URL(base).origin)
    const parts = []
    for await (const piece of req) parts.push(piece)
    const body = Buffer.concat(parts)
    if (req.url === route + '/stop-generating') {
      stops++
      assert.equal(body.length, 0)
      assert.equal(req.headers['content-type'], undefined)
      return res.end('{"cancelledQueuedInputs":[]}')
    }
    assert.equal(req.url, route)
    posts++
    assert.ok(body.includes(generationId))
    res.writeHead(200, { 'Content-Type': 'application/jsonl' })
    return res.end('{"type":"stream","token":"Saved "}\n{"type":"stream","token":"cut')
  }
  assert.equal(req.method, 'GET')
  if (req.url === '/chat/api/v2/conversations/' + id) {
    reads++
    if (reads === 1) return res.destroy()
    if (mode === 'denied') { res.writeHead(403); return res.end() }
    return res.end(JSON.stringify({ json: reads === 2 ? { ...chat, messages: [] } : chat }))
  }
  assert.equal(req.headers.accept, 'text/event-stream')
  assert.ok(req.url.startsWith(stream))
  const cursor = req.url.slice(stream.length)
  opens.push(cursor)
  if (mode === 'denied') {
    res.writeHead(403)
    return res.end('sensitive')
  }
  if (mode === 'redirect') {
    res.writeHead(302, { Location: '/outside' })
    return res.end()
  }
  if (mode === 'wrong type') return res.end(end)
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
  if (mode === 'bad JSON') return res.end('id: 5\nevent: update\ndata: sensitive\n\n')
  if (mode === 'bad id') return res.end(update('5.1', { type: 'stream', token: 'bad' }))
  if (mode === 'empty') return res.end(caughtUp + heartbeat)
  if (mode === 'registering') {
    mode = 'registered'
    return res.end('event: end\ndata: {"status":"gone"}\n\n')
  }
  if (mode === 'registered') return res.end(update(5, { type: 'stream', token: 'ok' }) + end)
  if (mode === 'cancel') {
    return res.write(caughtUp + update(5, { type: 'stream', token: 'ok' }) +
      update(6, { type: 'stream', token: 'late' }))
  }
  if (cursor === '4') {
    const first = Buffer.from(heartbeat + update(4, { type: 'stream', token: 'duplicate' }) +
      update(5, { type: 'stream', token: '🐝\0' }).replaceAll('\n', '\r\n') + caughtUp)
    const split = first.indexOf('🐝') + 2
    res.write(first.subarray(0, split))
    await new Promise(resolve => setTimeout(resolve, 12))
    res.write(first.subarray(split))
    return res.end('id: 6\nevent: update\ndata: {"type":"stream","token":"uncommitted"}\n')
  }
  assert.equal(cursor, '5')
  // A terminal frame closes the client reader, even if the server has
  // not closed the socket. A skipped sequence is legitimate after a gap.
  res.write(update(5, { type: 'stream', token: 'duplicate' }) +
    update(6, { type: 'turnState', state: 'waiting' }) + caughtUp + heartbeat +
    update(8, { type: 'turnState', state: 'running' }) +
    update(9, { type: 'stream', token: ' here' }) +
    update(10, { type: 'finalAnswer', text: 'Saved 🐝 here' }) +
    update(11, { type: 'turnState', state: 'done' }) + end)
}

const server = createServer((req, res) => serve(req, res).catch(error => {
  failure = error
  res.destroy()
}))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
base = 'http://127.0.0.1:' + server.address().port + '/chat'
const client = createClient(base, { cookie: 'session=local' })
const replay = (handler, abort = signal) => client.replay(id, message, handler, noDelay, abort)
try {
  const token = createClient(base, { token: 'read-only' })
  await assert.rejects(token.replay(id, message, assert.fail, noDelay, signal), /session/)
  await assert.rejects(token.stop(id, undefined, signal), /session/)
  await assert.rejects(client.replay('../bad', message, assert.fail, noDelay, signal), /ID/)
  await assert.rejects(client.replay(id, { ...message, materializedSeq: -1 }, assert.fail, noDelay, signal), /replay/)
  assert.deepEqual(opens, [])
  await assert.rejects(client.send(id, { inputs: 'hello', generationId }, () => {}, signal),
    { code: 'CHAT_DISCONNECTED' })
  assert.deepEqual(await recoverPost(client, id, generationId, noDelay, signal), chat)
  assert.equal(reads, 3)
  mode = 'denied'
  await assert.rejects(recoverPost(client, id, generationId, noDelay, signal), { status: 403 })
  assert.equal(reads, 4)
  mode = 'normal'
  assert.equal(replyStatus({ ...chat, turnState: { status: 'failed' } }, generationId), 'Generation failed')
  assert.equal(replyStatus({ messages: [{ ...message, interrupted: true }] }, generationId), 'Generation interrupted')
  assert.equal(replyStatus(chat, generationId), 'Reply received')
  await assert.rejects(recoverPost(client, id, crypto.randomUUID(), noDelay, signal), /Incomplete/)
  const project = replayMessage(message)
  const seen = []
  const result = await replay((event, seq) => seen.push([seq, project(event).content]))
  assert.deepEqual(result, { status: 'completed', cursor: 11 })
  assert.deepEqual(opens, ['4', '5'])
  assert.deepEqual(seen.map(row => row[0]), [5, 6, 8, 9, 10, 11])
  assert.equal(seen[0][1], 'Saved 🐝')
  assert.equal(seen[3][1], 'Saved 🐝 here')
  assert.equal(message.content, 'Saved ')
  assert.equal(message.materializedSeq, 4)
  mode = 'cancel'
  const controller = new AbortController()
  const delivered = []
  await assert.rejects(replay(event => {
    delivered.push(event.token)
    controller.abort()
  }, controller.signal), { name: 'AbortError' })
  assert.deepEqual(delivered, ['ok'])
  assert.equal(stops, 0)
  await client.stop(id, undefined, signal)
  assert.equal(stops, 1)
  assert.equal(posts, 1)
  mode = 'registering'
  const deliveredAfterStart = []
  assert.deepEqual(await replay(event => deliveredAfterStart.push(event.token)), { status: 'completed', cursor: 5 })
  assert.deepEqual(deliveredAfterStart, ['ok'])
  assert.deepEqual(opens.slice(-2), ['4', '4'])
  assert.equal(posts, 1)
  let snapshots = 0
  const terminal = { ...message, updates: [{ type: 'turnState', state: 'done' }] }
  const observed = await settledReply({ async get() {
    return { ...chat, turnState: { status: 'done' }, messages: [snapshots++ ? terminal : message] }
  } }, id, message, value => value.messages.find(item => item.updates[0].state === 'running'), noDelay, signal)
  assert.equal(observed.reply, terminal)
  assert.equal(snapshots, 2)
  for (mode of ['denied', 'redirect', 'wrong type', 'bad JSON', 'bad id', 'empty']) {
    const start = opens.length
    await assert.rejects(replay(assert.fail), error => {
      assert.ok(!error.message.includes('sensitive'))
      if (mode === 'denied') assert.equal(error.status, 403)
      else if (mode === 'redirect') assert.equal(error.status, 302)
      else if (mode === 'empty') assert.equal(error.code, 'CHAT_DISCONNECTED')
      else assert.match(error.message, /Invalid Chat UI/)
      return true
    })
    assert.equal(opens.length - start, mode === 'empty' ? 4 : 1)
  }
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}

const tools = replayMessage({ ...message, content: 'Before', updates: [
  { type: 'tool', subtype: 'call', uuid: 't', call: { name: 'weather' } }
] })
tools({ type: 'tool', subtype: 'result', uuid: 't', result: { status: 'success' } })
tools({ type: 'routerMetadata', model: 'origin' })
const done = tools({ type: 'finalAnswer', text: 'After' })
assert.equal(done.content, 'Before\n\nAfter')
assert.equal(done.routerMetadata.model, 'origin')
assert.equal(formatTools(done.updates), 'Tool · weather · completed')
assert.equal(tools({ type: 'finalAnswer', text: 'Before', interrupted: true }).content, 'Before')
console.log('PASS Chat UI turn replay, cursor recovery, guest isolation, cancellation and tool continuity')
