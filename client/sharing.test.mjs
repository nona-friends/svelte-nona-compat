import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createClient, messagePath } from './api.js'

const ownerId = '1'.repeat(24)
const importedId = '2'.repeat(24)
const shareId = 'A_b-c01'
const [root, question, left, right, next, absent] = [1, 2, 3, 4, 5, 6].map(n =>
  '00000000-0000-4000-8000-00000000000' + n)
const source = {
  id: ownerId, shared: false, title: 'Trails', model: 'local/text', preprompt: 'Be concise.',
  rootMessageId: root, updatedAt: '2026-02-02T12:00:00.000Z',
  turnState: { status: 'done', messageId: right, serverNow: 1 },
  messages: [
    { id: root, from: 'system', content: 'Be concise.', children: [question], ancestors: [] },
    { id: question, from: 'user', content: 'Where?', children: [left, right], ancestors: [root],
      files: [{ type: 'hash', name: 'map.txt', value: 'a'.repeat(64), mime: 'text/plain' }] },
    { id: left, from: 'assistant', content: 'Forest', children: [], ancestors: [root, question] },
    { id: right, from: 'assistant', content: 'Coast', children: [], ancestors: [root, question],
      updates: [{ type: 'tool', result: { serverNow: 100 } }, { type: 'turnState', state: 'done' }] }
  ]
}
const shared = { ...source, id: shareId, shared: true, turnState: undefined }
const owned = { ...shared, id: importedId, shared: false }
const listing = '/chat/api/v2/conversations/'
const publication = '/chat/conversation/' + ownerId + '/share'
const calls = []
const writes = () => calls.filter(item => item.startsWith('POST'))
let current = source
let imported = owned
let mode = ''
let failure
let now = 10
let controller
let crossed = 0
const elsewhere = createServer((_, res) => { crossed++; res.end() })
elsewhere.listen(0, '127.0.0.1')
await once(elsewhere, 'listening')
const other = 'http://127.0.0.1:' + elsewhere.address().port

async function serve(req, res) {
  calls.push(req.method + ' ' + req.url)
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString()
  const fail = status => res.writeHead(status).end('private server text')
  const reply = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  const chat = data => reply({ json: data, meta: { values: { updatedAt: ['Date'] }, v: 1 } })
  assert.equal(req.headers.accept, 'application/json')
  if (req.headers.authorization) {
    assert.equal(req.headers.authorization, 'Bearer reader')
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.method, 'GET')
  } else assert.equal(req.headers.cookie, 'session=test')
  if (req.method === 'GET') {
    assert.equal(body, '')
    if (mode === 'redirect') return res.writeHead(302, { Location: other + '/chat/r/' + shareId }).end()
    if (req.url === listing + ownerId) {
      if (mode === 'abort read') controller.abort()
      return chat({ ...current, turnState: { ...current.turnState, serverNow: ++now } })
    }
    if (req.url === listing + shareId) {
      if (mode === 'gone') return fail(404)
      return chat({ ...shared, shared: mode !== 'private' })
    }
    assert.equal(req.url, listing + importedId)
    if (mode === 'readback') return fail(503)
    return chat(imported)
  }
  assert.equal(req.method, 'POST')
  assert.equal(req.headers.origin, origin)
  assert.equal(req.headers['content-type'], 'application/json')
  if (req.url === publication) {
    assert.equal(body, '')
    if (mode === 'malformed') return reply({ shareId: '../oops' })
    if (mode === 'dropped') return res.destroy()
    if (mode === 'abort write') controller.abort()
    return reply({ shareId })
  }
  assert.equal(req.url, listing + 'import-share')
  assert.deepEqual(JSON.parse(body), { shareId })
  if (mode === 'denied') return fail(403)
  if (mode === 'uncertain') return fail(500)
  if (mode === 'malformed') return reply({ conversationId: importedId })
  if (mode === 'wrong id') return reply({ json: { conversationId: shareId } })
  return reply({ json: { conversationId: importedId } })
}
const server = createServer((req, res) => serve(req, res).catch(error => { failure = error; res.destroy() }))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/chat/'
const url = base + 'r/' + shareId
const link = url + '?leafId=' + left
const named = { shareId, leafId: left, url: link }
const api = createClient(base, { cookie: 'session=test' })
const token = createClient(base, { token: 'reader' })
const issue = reason => ({ code: 'CHAT_SHARE', reason })
const http = status => ({ status, message: 'Chat UI HTTP ' + status })
try {
  const original = await api.get(ownerId)
  const before = calls.length
  for (const bad of [null, '', ownerId, '../oops', 'bare/id', url + '/', url + '#fragment',
    other + '/chat/r/' + shareId, origin + '/r/' + shareId, base + '../chat/r/' + shareId,
    base + 'r/%41_b-c01', link + '&more=1', link + '?leafId=' + right, url + '?leafId=bad',
    url + '?leafId=', base.replace('://', '://name@') + 'r/' + shareId]) {
    await assert.rejects(api.openShare(bad), issue('link'))
    await assert.rejects(api.importShare(bad), issue('link'))
  }
  await assert.rejects(token.share(original, left), issue('readOnly'))
  await assert.rejects(token.importShare(link), issue('readOnly'))
  await assert.rejects(api.share(original, absent), issue('branch'))
  await assert.rejects(api.share({ ...original, shared: true }), issue('readOnly'))
  await assert.rejects(api.share({ ...original, managedBy: {} }), issue('readOnly'))
  await assert.rejects(api.share({ ...original, turnState: { status: 'running' } }), issue('busy'))
  assert.equal(calls.length, before)

  for (const change of [
    chat => { chat.messages[3].content = 'A different alternative' },
    chat => { chat.messages[3].updates[0].result.serverNow++ },
    chat => { chat.messages[1].files[0].name = 'changed.txt' },
    chat => { chat.preprompt = 'Changed' },
    chat => { chat.updatedAt = '2026-02-03T12:00:00.000Z' }
  ]) {
    current = structuredClone(source)
    change(current)
    await assert.rejects(api.share(original, left), issue('stale'))
  }
  current = source
  mode = 'abort read'
  controller = new AbortController()
  await assert.rejects(api.share(original, left, controller.signal), { name: 'AbortError' })
  await assert.rejects(api.importShare(link, controller.signal), { name: 'AbortError' })
  mode = 'redirect'
  await assert.rejects(api.openShare(link), http(302))
  await assert.rejects(token.openShare(link), http(302))
  mode = 'gone'
  await assert.rejects(api.importShare(link), http(404))
  mode = 'private'
  await assert.rejects(api.importShare(link), issue('invalid'))
  mode = ''
  await assert.rejects(api.openShare(url + '?leafId=' + absent), issue('branch'))
  await assert.rejects(api.importShare(url + '?leafId=' + absent), issue('branch'))
  assert.equal(writes().length, 0)

  const publishing = api.share(original, left)
  await assert.rejects(api.importShare(link), issue('busy'))
  assert.deepEqual(await publishing, named)
  assert.deepEqual(calls.slice(-2), ['GET ' + listing + ownerId, 'POST ' + publication])
  assert.equal((await api.share(original)).url, url)
  assert.equal(original.turnState.serverNow, 11)
  const view = await token.openShare(link.replace('/r/', '/conversation/'))
  assert.equal(view.chat.shared, true)
  assert.equal(view.url, link)
  assert.equal(messagePath(view.chat, view.leafId).at(-1).content, 'Forest')
  const count = calls.length
  assert.deepEqual(await token.share(view.chat, left), named)
  assert.equal(calls.length, count)
  const latest = await api.openShare(shareId)
  assert.equal(latest.leafId, undefined)
  assert.equal(messagePath(latest.chat, latest.leafId).at(-1).content, 'Coast')
  mode = 'denied'
  await assert.rejects(api.importShare(link), http(403))
  mode = ''
  const result = await api.importShare(link)
  assert.deepEqual(calls.slice(-3), ['GET ' + listing + shareId, 'POST ' + listing + 'import-share',
    'GET ' + listing + importedId])
  assert.equal(result.chat.id, importedId)
  assert.equal(result.chat.shared, false)
  assert.equal(messagePath(result.chat, result.leafId).at(-1).id, left)
  assert.deepEqual(result.chat.messages, source.messages)
  imported = structuredClone(owned)
  imported.title = 'Local changes'
  imported.messages[2].children.push(next)
  imported.messages.push({ id: next, from: 'user', content: 'Continue', ancestors: [root, question, left] })
  const continued = await api.importShare(link)
  assert.equal(continued.chat.title, 'Local changes')
  assert.equal(messagePath(continued.chat, continued.leafId).at(-1).id, next)

  imported = structuredClone(owned)
  imported.messages.splice(2, 1)
  imported.messages[1].children = [right]
  await assert.rejects(api.importShare(link), { ...issue('readback'), message: /branch is missing/ })
  imported = { ...owned, shared: true }
  await assert.rejects(api.importShare(link), issue('readback'))
  imported = owned
  mode = 'readback'
  await assert.rejects(api.importShare(link), issue('readback'))
  for (mode of ['malformed', 'dropped', 'abort write']) {
    controller = new AbortController()
    const sent = writes().length
    await assert.rejects(api.share(original, left, controller.signal), {
      ...issue('uncertain'), uncertain: true, message: /snapshot may already be public/
    })
    assert.equal(writes().length, sent + 1)
  }
  for (mode of ['malformed', 'wrong id', 'uncertain']) {
    const sent = writes().length
    await assert.rejects(api.importShare(link), {
      ...issue('uncertain'), uncertain: true, message: /Check History/
    })
    assert.equal(writes().length, sent + 1)
  }
  assert.equal(crossed, 0)
} finally {
  for (const service of [server, elsewhere]) {
    service.closeAllConnections()
    service.close()
  }
  if (failure) throw failure
}
console.log('PASS Chat UI scoped share links, stale checks, branch import and uncertain writes')
