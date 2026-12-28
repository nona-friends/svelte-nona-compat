import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { destination, privateWriter, writePrivate } from './private-file.js'
import { choices, downloadWriter } from './files.js'
import { existsSync, mkdirSync, renameSync } from 'node:fs'

const root = mkdtempSync(join(tmpdir(), 'nona-write-'))
try {
  for (const name of ['.', '..', '/tmp/x', '../new', '..\\escaped', 'x/y', 'a\n.json',
    '.env', 'z\0a', 'á'.repeat(125), 'a.', 'F:x', ' .config']) {
    assert.throws(() => destination(root, name), { code: 'PRIVATE_FILE' })
  }
  assert.throws(() => destination('relative', 'test.json'), { code: 'PRIVATE_FILE' })
  const file = destination(root, 'данные.json')
  const bytes = Buffer.from([0, 1, 255, 19])
  const [trace, named, suspicious, archive] = choices({ id: 'a'.repeat(24) }, [
    { files: [{ type: 'hash', name: 'note.txt' }, { type: 'hash', name: 'safe\u202e.exe.txt' }] }])
  assert.equal(named.name, 'note.txt')
  assert.equal(suspicious.label, 'Attachment')
  assert.ok(suspicious.name.endsWith('.bin'))
  assert.deepEqual(choices({ id: 'x'.repeat(7), shared: true }, []).map(f => f.kind), ['archive'])
  assert.throws(() => downloadWriter(root, 'wrong.zip', trace), /extension/)
  assert.throws(() => downloadWriter(root, 'wrong.json', archive), /extension/)
  const folder = join(root, 'output')
  mkdirSync(folder)
  const save = privateWriter(folder, 'note.txt')
  renameSync(folder, join(root, 'old'))
  mkdirSync(folder)
  assert.throws(() => save(bytes), /changed/)
  assert.equal(existsSync(join(folder, 'note.txt')), false)
  writePrivate(file, bytes)
  assert.throws(() => destination(root, 'данные.json'), /already exists/)
  assert.throws(() => writePrivate(file, Buffer.from('new')), /already exists/)
  assert.deepEqual(readFileSync(file), bytes)
  if (process.platform !== 'win32') {
    assert.equal(statSync(file).mode & 0o777, 0o600)
    symlinkSync(root, join(root, 'alias'))
    symlinkSync(join(root, 'missing'), join(root, 'dangling'))
    for (const filename of ['alias', 'dangling']) {
      assert.throws(() => destination(root, filename), /already exists/)
    }
    assert.throws(() => destination(join(root, 'alias'), 'file'), /symbolic links/)
  }
  console.log('PASS private files, portable names, exact bytes and exclusive creation')
} finally { rmSync(root, { recursive: true, force: true }) }
