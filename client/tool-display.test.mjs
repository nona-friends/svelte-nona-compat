import assert from 'node:assert/strict'
import { formatTools } from './tool-display.js'

// MessageUpdate.ts and the events emitted by textGeneration/mcp/toolInvocation.ts.
const tool = { type: 'tool', uuid: '54dfe23c-b2cd-4dd4-bf4d-7e95148a1796' }
const call = {
  ...tool, subtype: 'call', call: { name: 'weather', parameters: { city: 'Paris', token: 'private' } },
  argumentsRaw: '{"password":"private"}', originalId: 'private', reasoning: 'private',
  content: 'private', fileRefs: [{ ref: 'private', name: 'private', version: 1 }]
}
const eta = { ...tool, subtype: 'eta', eta: 10 }
const progress = { ...tool, subtype: 'progress', progress: 1, total: 3, message: '▸ nested {"args":"private"}' }
const result = {
  ...tool, subtype: 'result',
  result: {
    status: 'success', display: true, call: { name: 'weather', parameters: {} },
    outputs: [{
      text: 'Sunny ☀\n[paper-reader] {"id":"private"}',
      content: [{ type: 'image', mimeType: 'image/png', sha: 'private' }],
      structured: { key: 'private' }, metadata: 'private'
    }]
  }
}
const second = { type: 'tool', uuid: 'f77a3136-9728-4826-a53c-d191b90ad480' }
const search = { ...second, subtype: 'call', call: { name: 'search', parameters: {} } }
const error = { ...second, subtype: 'error', message: 'Index offline' }
const failed = { ...second, subtype: 'result', result: {
  status: 'error', call: search.call, display: true, message: 'Index offline'
} }
const done = 'Tool · weather · completed'
const failedLine = 'Tool · search · failed'

assert.equal(formatTools([call]), 'Tool · weather · running')
assert.equal(formatTools([call, eta], true), 'Tool · weather · running\nETA · 10')
assert.equal(formatTools([call, eta, progress], true), 'Tool · weather · 1 / 3')
assert.equal(formatTools([call, progress, { ...progress, progress: 2 }]), 'Tool · weather · 2 / 3')
assert.equal(formatTools([call, { type: 'turnState', state: 'waiting', serverNow: 1 }]), 'Tool · weather · waiting')
assert.equal(formatTools([call, { type: 'status', status: 'finished' }]), 'Tool · weather · no result')

// Parallel calls finish out of order. Persisted history drops progress, and
// a compressed stream marker or a late notification must not reopen a result.
const live = [call, eta, search, progress, error, result, progress]
const stored = [call, search, { type: 'stream', token: '', len: 4 }, failed, result]
for (const updates of [live, stored]) {
  assert.equal(formatTools(updates), done + '\n' + failedLine)
  assert.equal(formatTools(updates, true), done + '\nResult · Sunny ☀\n' + failedLine + '\nError · Index offline')
}
assert.equal(formatTools([result], true), done + '\nResult · Sunny ☀')
assert.equal(formatTools([error], true), 'Tool · unnamed · failed\nError · Index offline')
for (const display of [false, undefined, 'true']) {
  assert.equal(formatTools([{ ...result, result: { ...result.result, display } }], true), done)
  assert.equal(formatTools([{ ...failed, result: { ...failed.result, display } }], true), failedLine)
}
assert.equal(formatTools([result], 'true'), done)
for (const message of ['Authorization: Basic private', 'token=private', 'Bearer private',
  'https://me:private@host/', 'command --password private']) {
  assert.equal(formatTools([search, { ...error, message }], true), failedLine + '\nError · [redacted]')
}
for (const updates of [null, {}, [null, {}, { type: 'reasoning', token: 'private' },
  { ...call, uuid: '' }, { ...tool, subtype: 'other' }, { ...progress, progress: NaN },
  { ...result, result: null }, { ...error, message: {} }]]) {
  assert.equal(formatTools(updates, true), '')
}
const dirty = { ...error, message: 'a\0b\nc\u202ed\ud800🐝' }
const clean = formatTools([dirty], true)
assert.ok(clean.isWellFormed() && clean.endsWith('🐝'))
assert.doesNotMatch(clean, /[\0\u202e]|\nc/)
const many = Array.from({ length: 100 }, (_, i) => ({
  ...call, uuid: 'call-' + i, call: { name: 'tool_' + i, parameters: {} }
}))
const capped = formatTools(many, true)
assert.ok(capped.startsWith('Earlier tools omitted') && capped.endsWith('Tool · tool_99 · running'))
assert.ok(capped.length < 20000)
console.log('PASS live and stored tool summaries, explicit text previews, privacy and display bounds')
