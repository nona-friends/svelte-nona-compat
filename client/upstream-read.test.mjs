import assert from 'node:assert/strict'
import { upstreamRead } from './upstream-read.mjs'

const url = 'https://example.invalid/pinned/source'
const waits = []
const codes = [503, 502, 200]
const get = async (target, { signal }) => {
  assert.equal(target, url)
  assert.ok(signal instanceof AbortSignal)
  return new Response(new Uint8Array([0, 255]), { status: codes.shift() })
}
assert.deepEqual(await upstreamRead(url, get, ms => waits.push(ms)), Buffer.from([0, 255]))
assert.deepEqual(waits, [1000, 3000])
await assert.rejects(upstreamRead(url, () => new Response(null, { status: 404 }), assert.fail), { status: 404 })
let attempts = 0
await assert.rejects(upstreamRead(url, () => {
  attempts++
  return new Response(null, { status: 503 })
}, () => {}), { status: 503 })
assert.equal(attempts, 4)
console.log('PASS bounded upstream retry, binary content and permanent failure')
