import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { snapshot, fileParts, fitsModel, reusable, maxFiles } from './attachments.js'

const directory = mkdtempSync(join(tmpdir(), 'nona-attachments-'))
try {
  function write(name, data) {
    const path = join(directory, name)
    writeFileSync(path, data)
    return path
  }
  const text = 'Казань · café 🐝\r\n'
  const path = write('notes.txt', text)
  const doc = snapshot(path)
  write('notes.txt', 'replacement')
  assert.deepEqual(doc, { name: 'notes.txt', type: 'base64', mime: 'text/plain', value: Buffer.from(text).toString('base64') })
  for (const [name, data] of [['zero.txt', ''], ['invalid.txt', Buffer.of(0xff)], ['nul.md', '\0'],
    ['wrong;name.csv', 'x'], ['data.txt', Buffer.alloc(1024 * 1024 + 1)], ['private.bin', 'x']]) {
    assert.throws(() => snapshot(write(name, data)), { code: 'CHAT_ATTACHMENT' })
  }
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const image = write('picture.PNG', png)
  assert.throws(() => snapshot(image), /model/)
  assert.throws(() => snapshot(image, { multimodal: true, multimodalAcceptedMimetypes: ['image/jpeg'] }), /model/)
  const picture = snapshot(image, { multimodal: true, multimodalAcceptedMimetypes: ['image/*'] })
  assert.throws(() => snapshot(write('broken.png', text), { multimodal: true }), /signature/)
  assert.equal(picture.mime, 'image/png')
  const saved = { ...doc, type: 'hash', value: 'a'.repeat(64) }
  const savedImage = { ...saved, name: picture.name, mime: picture.mime }
  assert.equal(fitsModel([saved, savedImage], { multimodal: false }), false)
  assert.equal(fitsModel([picture], undefined), false)
  assert.equal(fitsModel([savedImage], { multimodal: true }), true)
  assert.equal(fitsModel([doc, saved], undefined), true)
  assert.equal(reusable([saved]), true)
  assert.equal(reusable([doc]), false)
  assert.throws(() => fileParts([saved], 'test', false))
  assert.throws(() => fileParts(Array(maxFiles + 1).fill(doc), 'test', true))
  for (const change of [{ name: 'a\r\nb' }, { name: '../a' }, { name: 'bad"file' },
    { name: 'bad;file' }, { mime: 'text/plain\r\nX-Header: unsafe' }, { value: 'a\r\n--test' }]) {
    assert.throws(() => fileParts([{ ...doc, ...change }], 'test', false))
    assert.equal(reusable([{ ...saved, ...change }]), false)
  }
  const body = fileParts([doc, picture, saved], 'test', true) + '--test--\r\n'
  assert.ok(!body.includes(directory))
  const form = await new Response(body, { headers: { 'Content-Type': 'multipart/form-data; boundary=test' } }).formData()
  const all = form.getAll('files')
  assert.deepEqual(all.map(f => f.name), ['base64;notes.txt', 'base64;picture.PNG', 'hash;notes.txt'])
  assert.deepEqual(all.map(f => f.type), ['text/plain', 'image/png', 'text/plain'])
  assert.equal(Buffer.from(await all[0].text(), 'base64').toString(), text)
  assert.deepEqual(Buffer.from(await all[1].text(), 'base64'), png)
  assert.equal(await all[2].text(), saved.value)
  console.log('PASS text and image snapshots, per-model restrictions, multipart encoding and saved files')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
