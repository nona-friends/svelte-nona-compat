// Run after npm run prepare:client, from Node.js 22.22.3 or newer.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createClient, messagePath } from './api.js'

const chatId = '0123456789abcdef01234567'
const root = '01d72154-57fe-49f4-b593-c99e385a73cc'
const generationId = '157c57df-2569-4931-b8ed-6bf0a0a96b11'
const model = 'org/test'
const timestamp = '2026-12-27T01:02:03.000Z'
const other = 'a'.repeat(24)
const oldest = 'b'.repeat(24)
const initial = {
  id: chatId, title: 'New Chat', model, rootMessageId: root,
  messages: [{ id: root, from: 'system', content: '', ancestors: [], children: [] }]
}
const thread = {
  ...initial, title: 'Two paths', updatedAt: timestamp,
  messages: [
    { ...initial.messages[0], children: ['a', 'b'] },
    { id: 'a', from: 'user', content: 'Earlier', ancestors: [root], children: ['c'] },
    { id: 'c', from: 'assistant', content: 'Reply', ancestors: [root, 'a'], children: [],
      updates: [{ type: 'routerMetadata', model }] },
    { id: 'b', from: 'user', content: 'Latest', ancestors: [root], children: [] }
  ]
}
const list = {
  json: { conversations: [{ _id: chatId, id: chatId, model, title: thread.title, updatedAt: timestamp }], hasMore: true },
  meta: { values: {
    'conversations.0._id': [['custom', 'ObjectId']],
    'conversations.0.id': [['custom', 'ObjectId']],
    'conversations.0.updatedAt': ['Date']
  }, v: 1 }
}
const pages = [
  [{ id: chatId, title: 'Café [notes]' }, { id: other, title: 'Unrelated' }],
  [{ id: chatId, title: 'Café [notes]' }, { id: oldest, title: 'Café [notes]' }]
]
const abortSearch = new AbortController()
const generated = structuredClone(initial)
function append(parent, from, content) {
  const id = crypto.randomUUID()
  generated.messages.push({ id, from, content, ancestors: [...parent.ancestors, parent.id], children: [] })
  parent.children.push(id)
  return generated.messages.at(-1)
}
const question = append(generated.messages[0], 'user', 'Earlier question')
const answer = append(question, 'assistant', 'Earlier answer')
// Neither retry target is the last message, and they have different parents.
append(answer, 'user', 'Original follow-up')

let origin
let failure
let redirected = false
let stopped = false
let calls = 0
let detail = thread

async function serve(req, res) {
  calls++
  const json = data => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  if (req.url === '/outside') {
    redirected = true
    return json(list)
  }
  const route = req.method + ' ' + req.url
  if (/^GET \/chat\/api\/v2\/conversations\?p=[01]$/.test(route) &&
      (req.headers.authorization || ['session=search', 'session=cancel', 'session=repeat'].includes(req.headers.cookie))) {
    if (req.headers.authorization) assert.equal(req.headers.authorization, 'Bearer test-token')
    const page = Number(route.at(-1))
    if (req.headers.cookie === 'session=cancel' && page === 1) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.write('{"json":')
      abortSearch.abort()
      return
    }
    if (req.headers.cookie === 'session=repeat') return json(list)
    return json({ json: { conversations: pages[page], hasMore: page === 0 } })
  }
  if (route === 'GET /chat/api/v2/conversations?p=0') {
    assert.equal(req.headers.cookie, 'session=initial')
    res.setHeader('Set-Cookie', [
      'session=updated; Expires=Wed, 09 Jun 2038 10:18:14 GMT; Path=/; HttpOnly',
      'foreign=no; Path=/elsewhere',
      'secure=no; Secure; Path=/',
      'old=no; Max-Age=0; Path=/'
    ])
    return json(list)
  }
  if (route === 'GET /chat/api/v2/conversations?p=1') {
    assert.equal(req.headers.cookie, 'session=updated')
    return json({ json: { conversations: [], hasMore: false } })
  }
  if (route === 'GET /chat/api/v2/conversations?p=2') {
    res.writeHead(302, { Location: origin + '/outside' })
    return res.end()
  }
  if (route === 'GET /chat/api/v2/conversations?p=3') {
    res.writeHead(401)
    return res.end('sensitive server detail')
  }
  if (route === 'GET /chat/api/v2/conversations?p=4') {
    res.writeHead(200, { 'Content-Length': 9 * 1024 * 1024 })
    return res.write('too large')
  }
  if (route === 'GET /chat/api/v2/conversations?p=5') return res.end('bad sensitive JSON')
  if (route === 'GET /chat/api/v2/conversations?p=6') {
    return json({ json: { conversations: [{ _id: '../bad', title: 'Bad' }], hasMore: false } })
  }
  if (route === 'GET /chat/api/v2/conversations?p=7') {
    return json({ json: { conversations: [{ _id: chatId, id: 'a'.repeat(24), title: 'Mismatch' }], hasMore: false } })
  }
  if (route === 'GET /chat/api/v2/conversations?p=8') {
    return json({ json: { conversations: [list.json.conversations[0], list.json.conversations[0]], hasMore: false } })
  }
  if (route === 'GET /chat/api/v2/conversations?p=9') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    const chunk = ' '.repeat(1024 * 1024)
    for (let i = 0; i < 9; i++) res.write(chunk)
    return res.end()
  }
  if (route === 'GET /chat/api/v2/conversations/' + chatId) {
    if (req.headers.cookie === 'session=created') return json({ json: generated })
    assert.equal(req.headers.cookie, 'session=updated')
    return json({ json: detail, meta: { values: { updatedAt: ['Date'] }, v: 1 } })
  }
  if (route === 'GET /chat/api/v2/models') {
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, 'Bearer test-token')
    return json({ json: [{ id: model, displayName: 'Test model' }] })
  }

  assert.equal(req.headers.origin, origin)
  assert.equal(req.headers.authorization, undefined)
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks)
  if (route === 'PATCH /chat/api/v2/conversations/' + chatId) {
    assert.equal(req.headers.cookie, 'session=updated')
    assert.equal(req.headers['content-type'], 'application/json')
    const payload = JSON.parse(body.toString())
    const title = payload.title
    assert.deepEqual(payload, { title: title.trim() })
    assert.ok(title.length > 0 && title.length <= 100)
    if (title === 'Denied') {
      res.writeHead(403)
      return res.end('private details')
    }
    if (title === 'Rejected') return json({ json: { success: false } })
    detail = { ...detail, title: title.replace(/<\/?think>/gi, '').trim() }
    if (title === 'Empty' || title === 'No content') {
      res.writeHead(title === 'Empty' ? 200 : 204)
      return res.end()
    }
    return json({ json: { success: true } })
  }
  if (route === 'POST /chat/conversation') {
    assert.equal(req.headers.cookie, undefined)
    assert.deepEqual(JSON.parse(body.toString()), { model })
    res.setHeader('Set-Cookie', 'session=created; Path=/; HttpOnly')
    return json({ conversationId: chatId, conversation: JSON.stringify({ json: initial }) })
  }
  assert.equal(req.headers.cookie, 'session=created')
  if (route === 'POST /chat/conversation/' + chatId + '/stop-generating') {
    assert.deepEqual(JSON.parse(body.toString()), { generationId, seenContentLength: 2 })
    stopped = true
    return json({ cancelledQueuedInputs: ['queued-id'] })
  }
  assert.equal(route, 'POST /chat/conversation/' + chatId)
  const form = await new Response(body, { headers: { 'Content-Type': req.headers['content-type'] } }).formData()
  const data = JSON.parse(form.get('data'))
  if (data.is_retry === true) {
    assert.match(data.generationId, /^[a-f0-9-]{36}$/)
    assert.equal(data.is_continue, false)
    if (data.id === question.id) {
      assert.equal(data.inputs, 'Edited question')
      const edited = append(generated.messages[0], 'user', data.inputs)
      append(edited, 'assistant', 'Edited answer')
    } else {
      assert.equal(data.id, answer.id)
      assert.equal(Object.hasOwn(data, 'inputs'), false)
      append(question, 'assistant', 'New answer')
    }
    const text = generated.messages.at(-1).content
    res.writeHead(200, { 'Content-Type': 'application/jsonl' })
    res.write(JSON.stringify({ type: 'stream', token: text }) + '\n')
    return res.end(JSON.stringify({ type: 'finalAnswer', text, interrupted: false }) + '\n')
  }
  assert.equal(data.id, root)
  assert.equal(data.is_retry, false)
  assert.match(data.generationId, /^[a-f0-9-]{36}$/)
  res.writeHead(200, { 'Content-Type': 'application/jsonl' })
  if (data.inputs === 'wait') {
    assert.equal(data.generationId, generationId)
    return res.write('{"type":"stream","token":"🐝"}\n')
  }
  if (data.inputs === 'error') {
    return res.end('{"type":"status","status":"error","statusCode":402,"message":"sensitive"}\n')
  }
  if (data.inputs === 'short') return res.end('{"type":"stream","token":"unfinished"}\n')
  assert.equal(data.inputs, 'Hello\r\n----NonaChatUI\nПривет')
  const event = JSON.stringify({ type: 'stream', token: 'Café 🐝'.padEnd(16, '\0') })
  const first = Buffer.from(event + '\r\n')
  const split = first.indexOf('🐝') + 1
  res.write(first.subarray(0, split))
  await new Promise(resolve => setTimeout(resolve, 15))
  res.write(first.subarray(split))
  res.end('{"type":"finalAnswer","text":"Café 🐝","interrupted":false}\n' +
    ' '.repeat(4096) + '{"type":"status","status":"finished"}')
}

const server = createServer((req, res) => {
  serve(req, res).catch(error => {
    failure = error
    res.destroy()
  })
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/chat/'
try {
  const api = createClient(base, { cookie: 'session=initial' })
  const first = await api.list()
  assert.equal(first.conversations[0].id, chatId)
  assert.equal(first.conversations[0]._id, chatId)
  assert.equal(first.conversations[0].updatedAt.toISOString(), timestamp)
  assert.equal(first.hasMore, true)
  assert.deepEqual(await api.list(1), { conversations: [], hasMore: false })
  const chat = await api.get(chatId)
  assert.deepEqual(messagePath(chat).map(m => m.id), [root, 'b'])
  assert.deepEqual(messagePath(chat, 'a').map(m => m.id), [root, 'a', 'c'])
  assert.equal(messagePath(chat, 'a')[2].updates[0].model, model)
  assert.deepEqual(messagePath({ messages: [] }), [])
  const legacy = chat.messages.slice(1, 3).map(({ id, from, content }) => ({ id, from, content }))
  assert.deepEqual(messagePath({ messages: legacy }), legacy)
  assert.deepEqual(messagePath({ messages: legacy }, 'a'), [legacy[0]])

  // The default leaf is 'b'. Even a broken edge inside the *other* branch
  // must be rejected at load time before a UI action can select it.
  for (const damage of [
    t => { t.rootMessageId = 'missing' },
    t => { t.messages[1].children = ['missing'] },
    t => { t.messages[1].children = ['c', 'c'] },
    t => { t.messages[1].children = [] },
    t => { t.messages[2].children = [root] },
    t => { t.messages[2].ancestors = ['b', 'a'] },
    t => { t.messages[2].ancestors = [root, 'missing'] },
    t => { t.messages[2].id = 'a' },
    t => { t.messages[2].children = [null] },
    t => { t.messages[2].ancestors = null },
    t => { delete t.rootMessageId }
  ]) {
    detail = structuredClone(thread)
    damage(detail)
    await assert.rejects(api.get(chatId), /Invalid Chat UI/)
  }
  detail = { ...thread, id: 'b'.repeat(24) }
  await assert.rejects(api.get(chatId), /Invalid Chat UI response/)
  detail = thread

  await assert.rejects(api.list(2), { status: 302 })
  assert.equal(redirected, false)
  await assert.rejects(api.list(3), { status: 401, message: 'Chat UI HTTP 401' })
  await assert.rejects(api.list(4), /too large/)
  await assert.rejects(api.list(5), { message: 'Invalid Chat UI JSON' })
  await assert.rejects(api.list(6), /Invalid Chat UI response/)
  await assert.rejects(api.list(7), /Invalid Chat UI response/)
  await assert.rejects(api.list(8), /Invalid Chat UI response/)
  await assert.rejects(api.list(9), /too large/)
  const search = createClient(base, { cookie: 'session=search' })
  const matches = await search.search('  CAFÉ [nOT  ')
  assert.deepEqual(matches, { conversations: [pages[0][0], pages[1][1]], hasMore: false })
  assert.deepEqual((await search.search('.*')).conversations, [])
  assert.deepEqual(await search.search(' '), { conversations: pages[0], hasMore: true })
  const repeat = createClient(base, { cookie: 'session=repeat' })
  await assert.rejects(repeat.search('nothing'), /pagination did not advance/)
  const cancel = createClient(base, { cookie: 'session=cancel' })
  await assert.rejects(cancel.search('Café', abortSearch.signal), { name: 'AbortError' })
  for (const title of ['Café <ThInK>ideas</think>', 'Empty', 'No content', 'ü'.repeat(100)]) {
    const saved = await api.rename(chatId, '   ' + title + '  ')
    assert.equal(saved, title.startsWith('Café') ? 'Café ideas' : title)
    assert.equal((await api.get(chatId)).title, saved)
  }
  await assert.rejects(api.rename(chatId, 'Denied'), { status: 403, message: 'Chat UI HTTP 403' })
  await assert.rejects(api.rename(chatId, 'Rejected'), /Invalid Chat UI response/)
  assert.equal((await api.get(chatId)).title, 'ü'.repeat(100))
  const token = createClient(base, { token: 'test-token' })
  assert.equal((await token.models())[0].id, model)
  assert.deepEqual((await token.search('unrel')).conversations, [pages[0][1]])
  const before = calls
  await assert.rejects(token.create(model), /session/)
  await assert.rejects(token.rename(chatId, 'Not allowed'), /session/)
  await assert.rejects(token.send(chatId, { id: answer.id, is_retry: true }), /session/)
  await assert.rejects(api.rename('shareId', 'Not owned'), /ID/)
  await assert.rejects(api.rename(chatId, '  '), /title/)
  await assert.rejects(api.rename(chatId, '<think></think>'), /title/)
  await assert.rejects(api.rename(chatId, '🐝'.repeat(51)), /title/)
  await assert.rejects(api.send(chatId, { is_retry: true, inputs: 'Missing target' }), /parent ID/)
  await assert.rejects(api.send(chatId, { is_retry: true, id: question.id, inputs: '   ' }), /prompt/)
  await assert.rejects(api.send(chatId, { is_retry: 'false', inputs: 'bad flag' }), /retry flag/)
  await assert.rejects(api.list(-1), /page/)
  await assert.rejects(api.get('../admin'), /ID/)
  await assert.rejects(api.send(chatId, { id: 'bad', inputs: 'invalid parent' }), /parent ID/)
  await assert.rejects(api.send(chatId, { inputs: 'invalid ID', generationId: 'bad' }), /generation ID/)
  await assert.rejects(api.stop(chatId, { generationId, seenContentLength: -1 }), /stop point/)
  await assert.rejects(api.send(chatId, { inputs: '🐝'.repeat(2 * 1024 * 1024) }), /request too large/)
  assert.throws(() => createClient('https://user:password@example.com/chat'), /URL/)
  assert.throws(() => createClient('http://example.com'), /URL/)
  assert.throws(() => createClient(base, { cookie: 'a=1', token: 'x' }), /credentials/)
  assert.throws(() => createClient(base, { cookie: 'a=1\r\nX-foo: bad' }), /cookie/)
  assert.equal(calls, before)

  const guest = createClient(base)
  assert.deepEqual(await guest.create(model), initial)
  const events = []
  const result = await guest.send(chatId, { id: root, inputs: 'Hello\r\n----NonaChatUI\nПривет' },
    event => events.push(event))
  assert.deepEqual(result, { text: 'Café 🐝', interrupted: false })
  assert.equal(events[0].token, 'Café 🐝')
  assert.deepEqual(events.map(e => e.type), ['stream', 'finalAnswer', 'status'])
  const edit = await guest.send(chatId, { id: question.id, is_retry: true, inputs: 'Edited question' })
  assert.equal(edit.text, 'Edited answer')
  const edited = await guest.get(chatId)
  assert.deepEqual(messagePath(edited).slice(1).map(m => m.content), ['Edited question', 'Edited answer'])
  const retry = await guest.send(chatId, { id: answer.id, is_retry: true })
  assert.equal(retry.text, 'New answer')
  const refreshed = await guest.get(chatId)
  assert.deepEqual(messagePath(refreshed).slice(1).map(m => m.content), ['Earlier question', 'New answer'])
  assert.equal(messagePath(refreshed, answer.id).at(-1).content, 'Original follow-up')
  assert.equal(messagePath(refreshed, edited.messages.at(-1).id).at(-1).content, 'Edited answer')
  await assert.rejects(guest.send(chatId, { id: root, inputs: 'short' }), /Incomplete/)
  await assert.rejects(guest.send(chatId, { id: root, inputs: 'error' }),
    { status: 402, message: 'Chat UI HTTP 402' })

  const controller = new AbortController()
  const watchdog = setTimeout(() => controller.abort(), 3000)
  let seenContentLength = 0
  try {
    await assert.rejects(guest.send(chatId, { id: root, inputs: 'wait', generationId }, event => {
      seenContentLength = event.token.length
      controller.abort()
    }, controller.signal), { name: 'AbortError' })
  } finally {
    clearTimeout(watchdog)
  }
  assert.equal(seenContentLength, 2)
  assert.equal(stopped, false)
  assert.deepEqual(await guest.stop(chatId, { generationId, seenContentLength }), { cancelledQueuedInputs: ['queued-id'] })
  assert.equal(stopped, true)
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS Chat UI history, title search, rename, sessions, branch generation and stop')
