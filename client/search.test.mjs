import assert from 'node:assert/strict'
import { messagePath } from './api.js'
import { chunkSize } from './display.js'
import { historyPage, rowsPerPage } from './history.js'
import { matchPosition, matchSplit, searchMessages, transcriptChunk } from './search.js'

const rows = Array.from({ length: 9 }, (_, i) => ({
  id: String(i).repeat(24), title: i === 8 ? 'Orchard notes' : 'Trip'
}))
const tree = {
  id: rows[7].id, rootMessageId: 'root',
  messages: [
    { id: 'root', from: 'system', content: 'Orchard instructions', children: ['question'] },
    { id: 'question', from: 'user', content: 'Which way?', children: ['old', 'new'], ancestors: ['root'] },
    { id: 'old', from: 'assistant', content: 'İ 🐝 Orchard Café\nORCHARD', children: ['follow'],
      ancestors: ['root', 'question'] },
    { id: 'follow', from: 'user', content: 'Where?', children: [], ancestors: ['root', 'question', 'old'] },
    { id: 'new', from: 'assistant', content: 'River [a.*?] $1 \\path', children: [], ancestors: ['root', 'question'] }
  ]
}
const chats = rows.map((row, i) => i === 7 ? tree : { id: row.id, messages: [{
  id: 'same-id', from: i % 2 ? 'assistant' : 'user', content: i < 6 ? 'Orchard ' + i : 'Other',
  files: [{ name: 'orchard.txt' }], updates: [{ type: 'tool', result: 'Orchard' }], reasoning: 'Orchard'
}] })
const reads = []
const progress = []
const control = new AbortController()
const client = {
  async get(...args) {
    const [id, signal] = args
    assert.equal(args.length, 2)
    assert.equal(signal, control.signal)
    reads.push(id)
    return chats.find(chat => chat.id === id)
  }
}
const query = '  ORcHArd  '
for (const error of [{ status: 404 }, { code: 'CHAT_LIMIT', message: 'Conversation response exceeds the 32 MiB limit.' }]) {
  const service = { async get(id) {
    if (id === rows[0].id) return chats[0]
    throw error
  } }
  await assert.rejects(searchMessages(service, rows, query, control.signal),
    { code: 'CHAT_SEARCH', message: error.status ? /2 of 9.*Refresh history/ : /2 of 9.*32 MiB/ })
}
assert.deepEqual(await searchMessages(client, rows, ' \t ', control.signal), [])
assert.equal(reads.length, 0)
const hits = await searchMessages(client, rows, query, control.signal, (i, total) => progress.push([i, total]))
assert.deepEqual(reads, rows.map(row => row.id))
assert.deepEqual(progress, rows.map((_, i) => [i + 1, rows.length]))
assert.equal(hits.length, 7)
assert.equal(historyPage(rows, query, 0).items[0], rows[8])
assert.equal(historyPage(hits, query, 0, true).summary, '1–6 of 7')
assert.equal(historyPage([], query, 0, true).summary, 'No matching messages')
const [hit] = historyPage(hits, query, rowsPerPage, true).items
assert.equal(hit.row, rows[7])
assert.equal(hit.messageId, 'old')
assert.equal(hit.excerpt, 'İ 🐝 Orchard Café ORCHARD')
assert.equal(matchPosition(tree, hit, query), 'İ 🐝 '.length)
assert.deepEqual(messagePath(tree, hit.messageId).map(m => m.id), ['root', 'question', 'old', 'follow'])
assert.equal(messagePath(tree).at(-1).id, 'new')
assert.equal(matchPosition(chats[1], hits[3], query), -1)
for (const change of [{ id: 'replaced' }, { content: 'No longer here' }, { from: 'system' }]) {
  const fresh = structuredClone(tree)
  Object.assign(fresh.messages[2], change)
  fresh.messages[4].content = 'Orchard'
  assert.equal(matchPosition(fresh, hit, query), -1)
}
for (const [value, id] of [['CAFÉ', 'old'], ['[a.*?] $1 \\path', 'new'], ['.*', 'new']]) {
  const found = await searchMessages(client, [rows[7]], value, control.signal)
  assert.deepEqual(found.map(item => item.messageId), [id])
}
const long = 'z'.repeat(125) + '😀' + 'a'.repeat(27) + 'Orchard\u0000\n' + 'x'.repeat(1000)
const brief = await searchMessages({ get: async () => ({ messages: [
  { id: 'long', from: 'user', content: long }
] }) }, [rows[0]], query)
assert.ok(brief[0].excerpt.includes('😀' + 'a'.repeat(27) + 'Orchard'))
assert.ok(brief[0].excerpt.length < 128 && brief[0].excerpt.isWellFormed())
assert.doesNotMatch(brief[0].excerpt, /[\x00-\x1f]/)

// Reaching a later failure must never expose the partial set, even if
// cancellation arrived just as get() resolved its last awaited response.
for (const cancel of [false, true]) {
  let count = 0
  const service = { async get(id, signal) {
    assert.equal(signal, control.signal)
    assert.equal(id, rows[count].id)
    if (++count === 3) {
      if (cancel) control.abort()
      else throw Object.assign(new Error('Chat UI HTTP 503'), { status: 503 })
    }
    return chats[count - 1]
  } }
  await assert.rejects(searchMessages(service, rows, query, control.signal),
    cancel ? { name: 'AbortError' } : { status: 503 })
  assert.equal(count, 3)
}
await assert.rejects(searchMessages(client, rows, query, control.signal), { name: 'AbortError' })

// Test a term crossing the ordinary page boundary and a supplementary
// character exactly on the proposed split. No page boundary may lose text.
assert.equal(matchSplit('Short answer', 4), 0)
for (const before of ['Quiet '.repeat(2500), '\n'.repeat(100)]) {
  const text = before + 'Orchard'
  const start = matchSplit(text, before.length)
  assert.ok(start > 0)
  const found = transcriptChunk(text, 1, start)
  assert.ok(found.indexOf('Orchard') >= 0 && found.indexOf('Orchard') <= 48)
  assert.ok(found.split('\n').length <= 3)
  assert.equal(transcriptChunk(text, 0, start) + found, text)
}
const transcript = 'x'.repeat(chunkSize - 52) + '🐝' + 'y'.repeat(47) + 'Orchard' + 'z'.repeat(chunkSize * 2)
const split = matchSplit(transcript, transcript.indexOf('Orchard'))
const first = Math.ceil(split / chunkSize)
const count = first + Math.ceil((transcript.length - split) / chunkSize)
const pages = Array.from({ length: count }, (_, i) => transcriptChunk(transcript, i, split))
assert.ok(pages[first].includes('Orchard'))
assert.equal(pages.join(''), transcript)
console.log('PASS Chat UI literal message search, hidden branches, stale hits, cancellation and long transcripts')
