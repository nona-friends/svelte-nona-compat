import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createClient } from './api.js'
import { activeTurn, replayMessage } from './replay.js'

const id = '0123456789abcdef01234567'
const messageId = '8fc88072-d3a4-43ee-a951-da7a8bd333be'
const elicitationId = '17b91a4c-aa97-4880-964c-83730e722a20'
const generationId = 'c21d7d8f-ad35-4cdd-9668-ac993fa78d31'
const otherId = '2bdd6926-c6e5-47b2-89fd-dcddc5257818'
const route = '/tenant/chat/conversation/' + id
const question = { elicitationId, messageId, mode: 'form', server: 'Calendar', message: 'Pick a date.' }
const content = { city: 'Казань', days: ['Mon', 'Wed'], nights: 2, notify: false }
const answer = { elicitationId, action: 'accept', content }
const assistant = { ...question, source: 'assistant', server: '' }
const catalog = [
  { id: 'calendar', type: 'base', name: 'Calendar', url: 'https://example.org/agenda' },
  { id: 'notes', type: 'custom', name: 'Notes', url: 'https://example.org/notes', headers: [] }
]
const selection = { selectedMcpServerNames: ['Calendar', 'Notes'],
  selectedMcpServers: [{ name: 'Notes', url: 'https://example.org/notes', headers: [] }] }
const none = { selectedMcpServerNames: [], selectedMcpServers: [] }
const calls = []
let failure
let origin
let cookie = 'session=local'
const server = createServer(async (req, res) => {
  try {
    const step = calls.shift()
    assert.ok(step, 'Unexpected request to the test deployment')
    assert.equal(req.headers.cookie, cookie)
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.origin, req.method === 'GET' ? undefined : origin)
    const pieces = []
    for await (const piece of req) pieces.push(piece)
    const body = Buffer.concat(pieces).toString('utf8')
    await step(req, body, res)
  } catch (error) {
    failure ??= error
    res.destroy()
  }
})

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}

function expectAnswer(expected, reply, status = 200) {
  calls.push((req, body, res) => {
    assert.equal(req.url, route + '/elicitation')
    assert.equal(req.method, 'POST')
    assert.equal(req.headers.accept, 'application/json')
    assert.equal(req.headers['content-type'], 'application/json')
    assert.deepEqual(JSON.parse(body), expected)
    if (typeof reply === 'function') return reply(res)
    json(res, status, reply)
  })
}

function expectResume(tools, reply) {
  calls.push((req, body, res) => {
    assert.equal(req.url, route)
    assert.equal(req.method, 'POST')
    assert.equal(req.headers.accept, 'application/jsonl, application/json')
    const match = /^multipart\/form-data; boundary=([A-Za-z0-9-]+)$/.exec(req.headers['content-type'])
    assert.ok(match)
    const head = '--' + match[1] + '\r\nContent-Disposition: form-data; name="data"\r\n\r\n'
    const tail = '\r\n--' + match[1] + '--\r\n'
    assert.ok(body.startsWith(head) && body.endsWith(tail))
    // No prompt, uploaded files, prior answer or synthetic user turn.
    assert.deepEqual(JSON.parse(body.slice(head.length, -tail.length)), {
      id: messageId, resumeElicitationId: elicitationId, generationId, is_retry: false, is_continue: false, ...tools
    })
    return reply(res)
  })
}

const pending = { type: 'elicitation', subtype: 'request', request: { elicitationId, mode: 'url', server: 'Calendar',
  message: 'Check the calendar.', url: 'https://example.org/calendar' } }
const resolved = { type: 'elicitation', subtype: 'resolved', elicitationId, action: 'accept', resolution: 'user' }
const next = { ...pending, request: { ...pending.request, elicitationId: otherId } }
const state = state => ({ type: 'turnState', state, serverNow: 1700000000000 })
const call = { type: 'tool', subtype: 'call', uuid: 'task', call: { name: 'calendar' } }
const source = { id: messageId, from: 'assistant', content: 'Before', materializedSeq: 6,
  updates: [call, pending, state('awaiting_input')] }
const snapshot = structuredClone(source)
const project = replayMessage(source)
const before = project(state('running'))
assert.deepEqual(before.updates, [call, pending, state('running')])
const after = project(resolved)
assert.deepEqual(after.updates, [call, pending, resolved, state('running')])
project(next)
project({ type: 'stream', token: ' and after' })
const parked = project(state('awaiting_input'))
assert.deepEqual(parked.updates, [call, pending, resolved, next, state('awaiting_input')])
assert.equal(parked.content, 'Before and after')
assert.equal(parked.id, messageId)
assert.deepEqual(source, snapshot)
assert.deepEqual(before.updates, [call, pending, state('running')])

// A continuation resumes the original assistant even when a second turn
// was appended while its question was open. Never subscribe to a user ID.
const resumed = { ...source, generationId }
const user = { id: 'later-user', from: 'user', content: 'Another question' }
const newer = { id: otherId, from: 'assistant', content: 'Another reply', generationId: otherId,
  materializedSeq: 3, updates: [state('done')] }
const messages = [resumed, user, newer]
for (const status of ['running', 'waiting', 'awaiting_input']) {
  assert.equal(activeTurn({ messages, turnState: { status, messageId } }), resumed)
}
for (const turnState of [undefined, { status: 'running' }, { status: 'running', messageId: user.id },
  { status: 'waiting', messageId: 'missing' }, { status: 'done', messageId }, { status: 'failed', messageId }]) {
  assert.equal(activeTurn({ messages, turnState }), newer)
}
assert.equal(activeTurn({ messages: [resumed, user] }), resumed)
assert.equal(activeTurn({ messages: [user], turnState: { status: 'running', messageId: user.id } }), undefined)
assert.equal(activeTurn(null), undefined)

server.listen(0, '127.0.0.1')
await once(server, 'listening')
origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/tenant/chat/'
const api = createClient(base, { cookie: 'session=local' })
const otherClient = createClient(base, { cookie: 'session=local' })
const token = createClient(base, { token: 'test-only' })
const denied = /unused continuation/
const malformed = /Invalid Chat UI question receipt/
const success = { ok: true, resume: true, messageId }
const settled = { already: false, resume: false, action: 'accept' }
const submit = (servers = [], signal) => api.answer(id, question, answer, servers, signal)
try {
  await assert.rejects(token.answer(id, question, answer, []), /owned conversation/)
  await assert.rejects(api.answer('shared1', question, answer, []), /owned conversation/)
  await assert.rejects(api.answer(id, question, { ...answer, elicitationId: otherId }), /Invalid question/)
  await assert.rejects(api.answer(id, question, { ...answer, action: 'cancel' }), /Invalid question/)
  await assert.rejects(api.answer(id, { ...question, mode: 'url' }, answer), /Invalid question/)
  await assert.rejects(submit(catalog), /tool selection/)
  await assert.rejects(submit([], AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(api.resume({ resume: true }, generationId), denied)

  calls.push((req, body, res) => {
    assert.equal(req.method, 'GET')
    assert.equal(req.url, route + '/stream?messageId=' + messageId + '&fromSeq=6')
    assert.equal(req.headers.accept, 'text/event-stream')
    assert.equal(body, '')
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('id: 7\nevent: update\ndata: ' + JSON.stringify(resolved) +
      '\n\nevent: end\ndata: {"status":"completed"}\n\n')
  })
  const target = activeTurn({ messages, turnState: { status: 'running', messageId } })
  const apply = replayMessage(target)
  const updates = []
  const end = await api.replay(id, target, update => updates.push(apply(update)), () => 0)
  assert.deepEqual(end, { status: 'completed', cursor: 7 })
  assert.equal(updates.length, 1)
  assert.equal(updates[0].id, messageId)
  assert.ok(updates[0].updates.some(u => u.subtype === 'resolved' && u.elicitationId === elicitationId))
  assert.deepEqual(resumed, { ...snapshot, generationId })

  calls.push((req, body, res) => {
    assert.equal(req.url, '/tenant/chat/api/mcp/servers')
    assert.equal(req.method, 'GET')
    assert.equal(body, '')
    json(res, 200, catalog)
  })
  const servers = await api.servers()
  // The server continues an assistant's own question from the answer
  // route. Only this case needs the tool selection on the JSON request.
  const ask = { elicitationId, action: 'accept', content: { q1: 'North' } }
  expectAnswer({ ...ask, ...selection }, { ok: true, resume: false, messageId })
  const done = await api.answer(id, assistant, ask, servers)
  assert.deepEqual(done, settled)
  await assert.rejects(api.resume(done, generationId), denied)
  const decline = { elicitationId, action: 'decline' }
  expectAnswer({ ...decline, ...none }, { ok: true, resume: false, messageId })
  assert.deepEqual(await api.answer(id, assistant, decline, []), { ...settled, action: 'decline' })
  expectAnswer({ ...ask, ...none }, success)
  await assert.rejects(api.answer(id, assistant, ask, []), malformed)
  const dismiss = { elicitationId, action: 'cancel' }
  expectAnswer(dismiss, { ok: true, resume: false })
  assert.deepEqual(await api.answer(id, { ...question, mode: 'url' }, dismiss, servers), { ...settled, action: 'cancel' })
  expectAnswer({ elicitationId, action: 'accept' }, { ok: true, resume: false })
  assert.deepEqual(await api.answer(id, { ...question, mode: 'url' }, { elicitationId, action: 'accept' }, servers), settled)

  // A durable MCP prompt gets one fresh multipart continuation. The
  // returned object's identity and the session that received it matter.
  expectAnswer(answer, success)
  const receipt = await submit(servers)
  assert.deepEqual(receipt, { ...settled, resume: true })
  await assert.rejects(otherClient.resume(receipt, generationId), denied)
  await assert.rejects(api.resume({ ...receipt }, generationId), denied)
  await assert.rejects(api.resume(receipt, 'bad-generation'), denied)
  servers[0].name = 'changed after the answer'
  servers[1].url = 'https://example.org/changed'
  const data = [resolved, { type: 'stream', token: 'Солнце 🐝\0\0' }, { type: 'finalAnswer', text: 'Солнце 🐝' }]
  expectResume(selection, res => {
    res.writeHead(200, { 'Content-Type': 'application/jsonl' })
    const bytes = Buffer.from(data.map(event => JSON.stringify(event)).join('\n'))
    const split = bytes.indexOf('🐝') + 1
    res.write(bytes.subarray(0, split))
    setImmediate(() => res.end(bytes.subarray(split)))
  })
  const events = []
  const running = api.resume(receipt, generationId, event => events.push(event))
  await assert.rejects(api.resume(receipt, otherId), denied)
  assert.deepEqual(await running, { text: 'Солнце 🐝', interrupted: false })
  assert.deepEqual(events, [resolved, { type: 'stream', token: 'Солнце 🐝' }, data[2]])
  await assert.rejects(api.resume(receipt, generationId), denied)

  // A previous answer can stand even though its continuation never
  // started. The server's earlier action is the only one to report.
  const conflict = { ok: false, message: 'private server detail', answered: { action: 'decline', resume: true, messageId } }
  expectAnswer(answer, res => {
    cookie = 'session=updated'
    res.setHeader('Set-Cookie', cookie + '; Path=/tenant/chat; HttpOnly')
    json(res, 409, conflict)
  })
  const earlier = await submit()
  assert.deepEqual(earlier, { already: true, action: 'decline', resume: true })
  expectResume(none, res => res.writeHead(200, { 'Content-Type': 'application/jsonl' }).end(''))
  assert.equal(await api.resume(earlier, generationId, () => assert.fail('Empty continuation emitted an event')), null)
  await assert.rejects(api.resume(earlier, generationId), denied)
  expectAnswer({ ...ask, ...none }, { ...conflict, answered: { action: 'cancel', resume: false, messageId } }, 409)
  const already = await api.answer(id, assistant, ask, [])
  assert.deepEqual(already, { already: true, action: 'cancel', resume: false })
  await assert.rejects(api.resume(already, generationId), denied)

  for (const status of [400, 403, 404, 409, 500]) {
    expectAnswer(answer, { message: 'private server detail' }, status)
    await assert.rejects(submit(), { status, message: 'Chat UI HTTP ' + status })
  }
  expectAnswer(answer, res => res.writeHead(302, { Location: '/elsewhere' }).end())
  await assert.rejects(submit(), { status: 302 })
  expectAnswer(answer, { ...conflict, answered: { action: 'unknown', resume: true, messageId } }, 409)
  await assert.rejects(submit(), malformed)
  expectAnswer(answer, { ...conflict, ok: true }, 409)
  await assert.rejects(submit(), { status: 409 })
  for (const invalid of [null, {}, { ...success, ok: false }, { ...success, messageId: otherId },
    { ...success, messageId: 'wrong' }, { ...success, resume: 1 }]) {
    expectAnswer(answer, invalid)
    await assert.rejects(submit(), malformed)
  }
  expectAnswer(answer, { ...success, text: 'X'.repeat(16384) })
  await assert.rejects(submit(), /response too large/)
  expectAnswer(answer, res => res.writeHead(409, { 'Content-Type': 'application/json' }).end('private server detail'))
  await assert.rejects(submit(), { message: 'Invalid Chat UI JSON' })

  const live = { ...question, messageId: 'live' }
  expectAnswer(answer, { ok: true, resume: true })
  await assert.rejects(api.answer(id, live, answer, []), /Missing parked message/)
  expectAnswer(answer, success)
  const fresh = await api.answer(id, live, answer, [])
  expectResume(none, res => res.writeHead(200, { 'Content-Type': 'application/jsonl' })
    .end(JSON.stringify({ type: 'stream', token: 'partial' }) + '\n'))
  await assert.rejects(api.resume(fresh, generationId), { code: 'CHAT_DISCONNECTED' })
  await assert.rejects(api.resume(fresh, generationId), denied)

  // A failed request can have reached the server. Never retry the POST
  // automatically, and never release a consumed continuation for reuse.
  expectAnswer(answer, success)
  const lost = await submit()
  expectResume(none, res => res.writeHead(503).end('private server detail'))
  await assert.rejects(api.resume(lost, generationId), { status: 503, message: 'Chat UI HTTP 503' })
  await assert.rejects(api.resume(lost, generationId), denied)
  expectAnswer(answer, success)
  const closed = await submit()
  api.disconnect()
  await assert.rejects(api.resume(closed, generationId), /session is closed/)
  assert.equal(calls.length, 0)
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS Chat UI answer envelopes, conflicts, replayed prompts and single-use session continuations')
