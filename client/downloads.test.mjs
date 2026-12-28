import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { crc32, deflateRawSync } from 'node:zlib'
import { createClient } from './api.js'

const id = '0123456789abcdef01234567'
const share = 'abc_X-1'
const hash = 'ab'.repeat(32)
const file = { type: 'hash', value: hash, name: '../remote-name', mime: 'application/octet-stream' }
const content = Buffer.from([0, 0xff, 0xed, 0x80, 0x0a, 0, 0x41])
const trace = {
  format: 'chat-ui-conversation-trace', version: 1, exportedAt: '2026-01-02T03:04:05.000Z',
  conversation: { id, title: 'Café 🐝', model: 'org/cpu', preprompt: '', messages: [] },
  services: [], artefacts: [], agentRuns: [], agentCalls: [], sources: [], files: [], toolImages: []
}
const raw = Buffer.from(JSON.stringify(trace, null, 2))

// Cover both stored members and yazl.addBuffer's deflate, UTF-8 flag and
// central-only timestamp extra field without adding a ZIP dependency.
function archive(names = ['conversations.json', 'assistants.json'], compress = false) {
  const parts = []
  const directory = []
  let offset = 0
  for (const name of names) {
    const bytes = Buffer.from('[]')
    const payload = compress ? deflateRawSync(bytes) : bytes
    const extra = compress ? Buffer.from([0x55, 0x54, 5, 0, 1, 0, 0, 0, 0]) : Buffer.alloc(0)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(compress ? 0x800 : 0, 6)
    header.writeUInt16LE(compress ? 8 : 0, 8)
    header.writeUInt16LE(33, 12)
    header.writeUInt32LE(crc32(bytes), 14)
    header.writeUInt32LE(payload.length, 18)
    header.writeUInt32LE(bytes.length, 22)
    header.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    header.copy(entry, 6, 4)
    entry.writeUInt16LE(extra.length, 30)
    entry.writeUInt32LE(offset, 42)
    directory.push(entry, Buffer.from(name), extra)
    parts.push(header, Buffer.from(name), payload)
    offset += header.length + name.length + payload.length
  }
  const records = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(names.length, 8)
  end.writeUInt16LE(names.length, 10)
  end.writeUInt32LE(records.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, records, end])
}

const zip = archive()
const compressed = archive(['avatar-test.jpg', 'assistants.json', 'file-test.txt', 'conversations.json'], true)
const directory = zip.readUInt32LE(zip.length - 6)
const badArchives = new Map([
  ['truncated', zip.subarray(0, -1)],
  ['unrelated', archive(['readme.txt', 'profile.json'])],
  ['nested', archive(['folder/conversations.json', 'assistants.json'])],
  ['missing', archive(['conversations.json', 'other.json'])],
  ['duplicate', archive(['conversations.json', 'assistants.json', 'conversations.json'])]
])
for (const [label, change] of [
  ['directory overflow', b => b.writeUInt32LE(0xffffffff, b.length - 6)],
  ['record overflow', b => b.writeUInt16LE(65535, directory + 30)],
  ['wrong count', b => { b.writeUInt16LE(3, b.length - 12); b.writeUInt16LE(3, b.length - 14) }],
  ['wrong local offset', b => b.writeUInt32LE(1, directory + 42)],
  ['wrong local name', b => b.writeUInt8(65, 30)],
  ['payload overflow', b => { b.writeUInt32LE(0xffffffff, directory + 20); b.writeUInt32LE(0xffffffff, 18) }]
]) {
  const copy = Buffer.from(zip)
  change(copy)
  badArchives.set(label, copy)
}
const requests = []
const started = Promise.withResolvers()
const closed = Promise.withResolvers()
let mode = ''
let failure
function serve(req, res) {
  const { authorization, cookie, accept } = req.headers
  requests.push({ url: req.url, authorization, cookie })
  assert.equal(req.method, 'GET')
  const admin = cookie === 'session=admin' || authorization === 'Bearer admin'
  if (req.url === '/chat/api/v2/user') {
    return res.end(JSON.stringify({ json: { id, username: 'Ada', isAdmin: admin, email: 'omit' } }))
  }
  assert.equal(req.headers['accept-encoding'], 'identity')
  if (mode === 'redirect') return res.writeHead(302, { Location: '/outside' }).end('private redirect')
  if (mode === 'login') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('private login')
  res.setHeader('Content-Disposition', 'attachment; filename="../remote-name"')
  if (req.url === '/chat/api/v2/conversations/' + id + '/export') {
    assert.equal(accept, 'application/json')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Set-Cookie', 'session=renewed; Path=/; HttpOnly')
    if (mode === 'json') return res.end('{"private detail"')
    if (mode === 'wrong') return res.end(JSON.stringify({ ...trace, conversation: { id: share, messages: [] } }))
    if (mode === 'envelope') return res.end(JSON.stringify({ json: trace }))
    if (mode === 'future') return res.end(JSON.stringify({ ...trace, version: 2 }))
    const split = raw.indexOf('🐝') + 1
    res.write(raw.subarray(0, split))
    return res.end(raw.subarray(split))
  }
  if (req.url === '/chat/api/v2/export') {
    assert.equal(accept, 'application/zip')
    if (!admin) return res.writeHead(cookie ? 403 : 401).end('private account')
    if (mode === 'cooldown') return res.writeHead(429).end('private quota')
    res.setHeader('Content-Type', 'application/zip')
    if (mode === 'compressed') return res.end(compressed)
    if (badArchives.has(mode)) return res.end(badArchives.get(mode))
    if (mode === 'oversize') {
      res.setHeader('Content-Length', 64 * 1024 * 1024 + 1)
      res.write('PK')
      return
    }
    res.write(zip.subarray(0, 1))
    return res.end(zip.subarray(1))
  }
  assert.ok([id, share].some(chat => req.url === '/chat/conversation/' + chat + '/output/' + hash))
  assert.equal(accept, '*/*')
  assert.equal(authorization, undefined)
  assert.equal(req.headers.range, undefined)
  res.setHeader('Content-Type', 'application/octet-stream')
  if (mode === 'partial') return res.writeHead(206, { 'Content-Range': 'bytes 0-1/7' }).end(content.subarray(0, 2))
  if (mode === 'missing') return res.writeHead(404).end('private file')
  if (mode === 'empty') return res.writeHead(200, { 'Content-Length': 0 }).end()
  if (mode === 'large') {
    const block = Buffer.alloc(1024 * 1024)
    for (let i = 0; i < 16; i++) res.write(block)
    return res.end('x')
  }
  if (mode === 'hold') {
    res.once('close', closed.resolve)
    res.write(content)
    started.resolve()
    return
  }
  res.setHeader('Content-Length', content.length)
  res.end(content)
}

const server = createServer((req, res) => {
  try { serve(req, res) } catch (error) { failure = error; res.destroy() }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/chat/'
const api = createClient(base, { cookie: 'session=original' })
const token = createClient(base, { token: 'admin' })
const admin = createClient(base, { cookie: 'session=admin' })
const http = status => ({ status, message: 'Chat UI HTTP ' + status })
const invalid = { code: 'CHAT_DOWNLOAD', message: 'Invalid Chat UI download.' }
try {
  assert.deepEqual(await admin.account(), { id, username: 'Ada', isAdmin: true })
  assert.deepEqual(await api.account(), { id, username: 'Ada', isAdmin: false })
  assert.deepEqual(await api.exportTrace(id), raw)
  assert.equal(requests.at(-1).cookie, 'session=original')
  assert.deepEqual(await api.downloadAttachment(id, file), content)
  assert.equal(requests.at(-1).cookie, 'session=renewed')
  assert.deepEqual(await api.downloadAttachment(share, file), content)
  assert.deepEqual(await admin.exportArchive(), zip)
  assert.deepEqual(await token.exportTrace(id), raw)
  assert.deepEqual(await token.exportArchive(), zip)
  assert.equal(requests.at(-1).authorization, 'Bearer admin')
  assert.equal(requests.at(-1).cookie, undefined)

  let count = requests.length
  const inline = { ...file, type: 'base64', value: content.toString('base64') }
  assert.deepEqual(await token.downloadAttachment(id, inline), content)
  await assert.rejects(token.downloadAttachment(id, file), /session is required/)
  await assert.rejects(api.exportTrace(share), /owned conversation/)
  await assert.rejects(api.exportTrace('../other'), /owned conversation/)
  await assert.rejects(api.downloadAttachment('../other', file), /Invalid saved attachment/)
  for (const value of ['../outside', hash + '?query', 'a'.repeat(63), 2, undefined]) {
    await assert.rejects(api.downloadAttachment(id, { ...file, value }), /Invalid saved attachment/)
  }
  for (const value of ['AA=A', 'AB==', 'a', '****']) {
    await assert.rejects(api.downloadAttachment(id, { ...inline, value }), /Invalid saved attachment/)
  }
  const aborted = AbortSignal.abort()
  await assert.rejects(api.exportTrace(id, aborted), { name: 'AbortError' })
  await assert.rejects(admin.exportArchive(aborted), { name: 'AbortError' })
  await assert.rejects(api.downloadAttachment(id, inline, aborted), { name: 'AbortError' })
  assert.equal(requests.length, count)

  await assert.rejects(createClient(base).exportArchive(), http(401))
  await assert.rejects(api.exportArchive(), http(403))
  mode = 'cooldown'
  count = requests.length
  await assert.rejects(admin.exportArchive(), http(429))
  assert.equal(requests.length, count + 1)
  mode = 'redirect'
  await assert.rejects(token.exportTrace(id), http(302))
  assert.equal(requests.length, count + 2)
  for (mode of ['wrong', 'json', 'envelope', 'future', 'login']) await assert.rejects(api.exportTrace(id), invalid)
  await assert.rejects(api.downloadAttachment(id, file), invalid)
  mode = 'partial'
  await assert.rejects(api.downloadAttachment(id, file), invalid)
  mode = 'missing'
  await assert.rejects(api.downloadAttachment(id, file), http(404))
  mode = 'empty'
  assert.deepEqual(await api.downloadAttachment(id, file), Buffer.alloc(0))
  mode = 'compressed'
  assert.deepEqual(await admin.exportArchive(), compressed)
  for (mode of badArchives.keys()) await assert.rejects(admin.exportArchive(), invalid, mode)
  mode = 'large'
  await assert.rejects(api.downloadAttachment(id, file), /exceeds 16 MiB/)
  mode = 'oversize'
  await assert.rejects(admin.exportArchive(), /exceeds 64 MiB/)

  mode = 'hold'
  const controller = new AbortController()
  const pending = assert.rejects(api.downloadAttachment(id, file, controller.signal), { name: 'AbortError' })
  let timeout
  const deadline = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error('Cancellation did not close the download')), 5000)
  })
  try {
    await Promise.race([started.promise, pending, deadline])
    controller.abort()
    await Promise.race([Promise.all([pending, closed.promise]), deadline])
  } finally { clearTimeout(timeout) }
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS Chat UI conversation traces, admin archives, saved attachments, limits and cancellation')
