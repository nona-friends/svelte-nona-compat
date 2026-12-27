import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { crc32, deflateSync } from 'node:zlib'
import { createClient, messagePath } from './api.js'
import { choices, matchChoice } from './files.js'
import { previewAttachment } from './preview.js'

const id = 'a'.repeat(24)
const shared = 'share_1'
const invalid = { code: 'CHAT_PREVIEW' }
const failed = { code: 'CHAT_DOWNLOAD' }
const inline = (data, mime = 'text/plain', name = 'note.txt') => ({
  type: 'base64', name, mime, value: Buffer.from(data).toString('base64')
})
const local = (...args) => previewAttachment(null, null, inline(...args))

function pngChunk(tag, payload) {
  const chunk = Buffer.alloc(12 + payload.length)
  chunk.writeUInt32BE(payload.length)
  chunk.write(tag, 4, 'ascii')
  payload.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

function png(width = 1, height = 1) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.from([0, 91, 210, 202, 255]))), pngChunk('IEND', Buffer.alloc(0))
  ])
}

// A one-component, one-pixel baseline JPEG. The DC and end-of-block
// symbols both use a one-bit code and the remaining six bits are padding.
function jpeg(width = 1, height = 1) {
  const frame = Buffer.from('ffc0000b080001000101011100', 'hex')
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  return Buffer.concat([
    Buffer.from('ffd8ffdb004300', 'hex'), Buffer.alloc(64, 1), frame,
    Buffer.from('ffc400260001', 'hex'), Buffer.alloc(16),
    Buffer.from('1001', 'hex'), Buffer.alloc(16), Buffer.from('ffda0008010100003f003fffd9', 'hex')
  ])
}

const note = 'First line · Казань 🐝\r\n' + 'a'.repeat(70000)
const raw = Buffer.from('\ufeff' + note)
const picture = png()
const photo = jpeg()
const saved = async (bytes, mime, name) => ({
  type: 'hash', name, mime,
  value: createHash('sha256').update(await new Blob([bytes]).text()).digest('hex')
})
const document = await saved(raw, 'text/plain', 'note.txt')
const graphic = await saved(picture, 'image/png', 'tile.png')
const camera = await saved(photo, 'image/jpeg', 'photo.jpg')
assert.notEqual(graphic.value, createHash('sha256').update(picture).digest('hex'))

assert.deepEqual(await local(raw), { kind: 'text', name: 'note.txt', mime: 'text/plain', size: raw.length, text: note })
for (const mime of ['text/markdown', 'text/html', 'text/x-python', 'application/json', 'application/xml', 'application/csv']) {
  assert.equal((await local('<b>Plain text only</b>', mime)).text, '<b>Plain text only</b>')
}
for (const [bytes, file] of [[picture, graphic], [photo, camera]]) {
  const result = await local(bytes, file.mime, file.name)
  assert.deepEqual(result, { kind: 'image', mime: file.mime, name: file.name, size: bytes.length, bytes, width: 1, height: 1 })
  await assert.rejects(local(bytes.subarray(0, -1), file.mime), invalid)
  await assert.rejects(local(Buffer.concat([bytes, Buffer.from('tail')]), file.mime), invalid)
}
const broken = Buffer.from(picture)
broken[broken.length - 15] ^= 1
await assert.rejects(local(broken, 'image/png'), invalid)
await assert.rejects(local(picture, 'image/jpeg'), invalid)
await assert.rejects(local(photo, 'image/png'), invalid)
for (const [w, h] of [[0, 1], [4097, 1], [1, 4097], [3000, 3000]]) {
  await assert.rejects(local(png(w, h), 'image/png'), invalid)
  await assert.rejects(local(jpeg(w, h), 'image/jpeg'), invalid)
}
for (const bytes of ['', 'before\0after', Buffer.from([0xff]), Buffer.alloc(1024 * 1024 + 1, 65)]) {
  await assert.rejects(local(bytes), invalid)
}
for (const value of ['AB==', 'not base64', 'AA=A', 'ä%%%']) {
  await assert.rejects(previewAttachment(null, null, { ...inline('x'), value }), invalid)
}

const calls = []
const started = Promise.withResolvers()
const closed = Promise.withResolvers()
let mode = ''
let failure
const server = createServer((req, res) => {
  try {
    calls.push(req.url)
    assert.equal(req.method, 'GET')
    assert.ok(req.headers.cookie === 'session=local' && !req.headers.authorization)
    assert.equal(req.headers['accept-encoding'], 'identity')
    assert.equal(req.headers.range, undefined)
    const [file, bytes] = [[document, raw], [graphic, picture], [camera, photo]].find(([item]) =>
      [id, shared].some(chat => req.url === '/chat/conversation/' + chat + '/output/' + item.value))
    assert.equal(req.headers.accept, file.mime)
    if (mode === 'redirect') return res.writeHead(302, { Location: '/not-an-attachment' }).end()
    if (mode === 'denied') return res.writeHead(403).end('private response')
    res.setHeader('Content-Type', mode === 'wrong' ? 'text/html' : mode === 'alias' ? 'text/csv' :
      file.mime + (file === document ? '; charset=utf-8' : ''))
    if (mode !== 'disposition') res.setHeader('Content-Disposition', 'attachment; filename="server.bin"')
    if (mode === 'partial') res.setHeader('Content-Range', 'bytes 0-1/100')
    if (mode === 'encoding') res.setHeader('Content-Encoding', 'gzip')
    if (mode === 'oversize') {
      res.setHeader('Content-Length', 8 * 1024 * 1024 + 1)
      return res.end()
    }
    if (mode === 'streamed') {
      res.write(Buffer.alloc(1024 * 1024, 65))
      return res.end('X')
    }
    if (mode === 'hold') {
      res.on('close', closed.resolve)
      res.write('first')
      started.resolve()
      return
    }
    res.end(mode === 'tampered' ? 'Different content' : bytes)
  } catch (error) { failure = error; res.destroy() }
})

server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/chat/'
const api = createClient(base, { cookie: 'session=local' })
const token = createClient(base, { token: 'synthetic' })
const open = (file, signal) => previewAttachment(api, id, file, signal)
try {
  const chat = { id, rootMessageId: 'r', messages: [
    { id: 'r', from: 'user', content: 'Where?', ancestors: [], children: ['left', 'right'] },
    { id: 'left', from: 'assistant', content: 'West', files: [graphic], ancestors: ['r'], children: [] },
    { id: 'right', from: 'assistant', content: 'East', files: [document], ancestors: ['r'], children: [] }
  ] }
  const branch = leaf => choices(chat, messagePath(chat, leaf)).filter(item => item.kind === 'file').map(item => item.file)
  assert.deepEqual(branch('left'), [graphic])
  assert.deepEqual(branch('right'), [document])
  const draft = inline('Local text')
  const mixed = choices(chat, messagePath(chat, 'left'), [draft])
  assert.equal(mixed[0].draft, 0)
  assert.equal((await open(mixed[0].file)).text, 'Local text')
  assert.deepEqual(mixed.filter(row => row.kind === 'file').map(row => row.file), [draft, graphic])
  const refreshed = choices(chat, messagePath(chat, 'left'))
  assert.equal(matchChoice(refreshed, mixed[0]), -1)
  assert.equal(matchChoice(refreshed, mixed[2]), 1)
  assert.equal(matchChoice(refreshed, mixed[3]), 2)
  assert.equal(matchChoice(choices(chat, messagePath(chat, 'right')), mixed[2]), -1)
  assert.equal((await api.downloadAttachment(undefined, draft)).toString(), 'Local text')
  await assert.rejects(api.downloadAttachment(undefined, graphic), failed)
  assert.equal(calls.length, 0)
  assert.deepEqual((await open(branch('left')[0])).bytes, picture)
  assert.equal((await open(branch('right')[0])).text, note)
  assert.deepEqual((await previewAttachment(api, shared, camera)).bytes, photo)
  assert.equal(calls.length, 3)
  const start = calls.length
  assert.equal((await previewAttachment(token, id, inline('snapshot'))).text, 'snapshot')
  await assert.rejects(previewAttachment(token, id, document), /session is required/)
  await assert.rejects(previewAttachment(api, '../other', document), failed)
  await assert.rejects(open(inline('snapshot'), AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(open(document, AbortSignal.abort()), { name: 'AbortError' })
  for (const patch of [
    { type: 'url' }, { name: '../outside' }, { value: 'https://example.invalid/file' },
    { mime: 'application/pdf' }, { mime: 'image/svg+xml' }, { mime: 'text/*' }, { mime: 'text/plain\r\nX: no' }
  ]) await assert.rejects(open({ ...document, ...patch }), invalid)
  assert.equal(calls.length, start)
  mode = 'tampered'
  await assert.rejects(open(document), { code: 'CHAT_PREVIEW', message: 'Attachment does not match its saved hash.' })
  mode = 'denied'
  await assert.rejects(open(document), { status: 403, message: 'Chat UI HTTP 403' })
  mode = 'redirect'
  await assert.rejects(open(document), { status: 302 })
  assert.equal(calls.length, start + 3)
  mode = 'alias'
  assert.equal((await open(document)).text, note)
  await assert.rejects(open(graphic), failed)
  for (mode of ['wrong', 'partial', 'encoding', 'disposition']) await assert.rejects(open(document), failed)
  mode = 'streamed'
  await assert.rejects(open(document), /exceeds 1 MiB/)
  mode = 'oversize'
  await assert.rejects(open(graphic), /exceeds 8 MiB/)
  mode = 'hold'
  const controller = new AbortController()
  const pending = assert.rejects(open(document, controller.signal), { name: 'AbortError' })
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Preview cancellation timed out')), 5000)
  })
  try {
    await Promise.race([started.promise, deadline])
    controller.abort()
    await Promise.race([Promise.all([pending, closed.promise]), deadline])
  } finally { clearTimeout(timer) }
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS local and saved previews, branch selection, image bounds, MIME, hashes and cancellation')
