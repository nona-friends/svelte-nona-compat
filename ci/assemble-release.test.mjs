import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./assemble-release.mjs', import.meta.url))
const name = 'svelte-nona-compat'
const archive = name + '-0.1.0.tgz'
const repo = 'nona-friends/' + name
const root = mkdtempSync(join(tmpdir(), name + '-release-'))
const read = file => readFileSync(join(root, file))
const write = (file, contents) => writeFileSync(join(root, file), contents)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root }).toString().trim()

try {
  git('init', '-q')
  git('config', 'user.name', 'Release test')
  git('config', 'user.email', 'release@example.invalid')
  git('config', 'core.autocrlf', 'false')
  git('config', 'commit.gpgSign', 'false')
  git('config', 'tag.gpgSign', 'false')
  git('commit', '--allow-empty', '-qm', 'Previous version')
  git('tag', '-a', 'v0.1.0', '-m', 'Wrong commit')

  const pkg = {
    name, version: '0.1.0', private: true, files: ['src', 'README.md'],
    peerDependencies: { svelte: '5.53.7' }
  }
  mkdirSync(join(root, 'src'))
  mkdirSync(join(root, 'package/src'), { recursive: true })
  mkdirSync(join(root, 'out'))
  const files = ['package.json', 'README.md', 'src/index.js']
  write('package.json', JSON.stringify(pkg))
  write('README.md', '# Test\n')
  write('src/index.js', 'export const value = 42\n')
  for (const file of files) write('package/' + file, read(file))
  git('add', ...files)
  git('commit', '-qm', 'Candidate')
  const commit = git('rev-parse', 'HEAD')
  const env = {
    ...process.env, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: '123',
    GITHUB_SHA: commit, GITHUB_REF: 'refs/pull/42/merge'
  }

  function pack(members = files, overrides = {}) {
    execFileSync('tar', ['-czf', 'out/' + archive, ...members.map(file => 'package/' + file)], { cwd: root })
    const digest = sha256(read('out/' + archive))
    write('out/' + archive + '.sha256', digest + '  ' + archive + '\n')
    write('out/consumer-receipt.json', JSON.stringify({
      archive, sha256: digest, commit, gtkSmoke: 'passed', ...overrides
    }))
  }
  function assemble(overrides = {}) {
    return spawnSync(process.execPath, [script], { cwd: root, env: { ...env, ...overrides }, encoding: 'utf8' })
  }
  function reject(pattern, overrides) {
    const result = assemble(overrides)
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, pattern)
    assert.ok(!existsSync(join(root, 'release')))
  }
  function accept(ref) {
    const result = assemble({ GITHUB_REF: ref })
    assert.equal(result.status, 0, result.stderr)
    const assets = [archive, archive + '.sha256', 'manifest.json'].sort()
    assert.deepEqual(readdirSync(join(root, 'release')).sort(), [...assets, 'SHA256SUMS'].sort())
    for (const file of [archive, archive + '.sha256']) assert.deepEqual(read('release/' + file), read('out/' + file))
    const sums = assets.map(file => sha256(read('release/' + file)) + '  ' + file + '\n')
    assert.equal(read('release/SHA256SUMS').toString(), sums.join(''))
    assert.deepEqual(JSON.parse(read('release/manifest.json')), {
      package: name, version: pkg.version, source_commit: commit, ref,
      workflow: 'https://github.com/' + repo + '/actions/runs/123',
      peerDependencies: pkg.peerDependencies,
      archive, sha256: sha256(read('out/' + archive)), gtkSmoke: 'passed'
    })
    rmSync(join(root, 'release'), { recursive: true })
  }

  pack()
  accept(env.GITHUB_REF)
  reject(/Checkout does not match/, { GITHUB_SHA: git('rev-parse', 'HEAD~1') })
  reject(/Unexpected release tag/, { GITHUB_REF: 'refs/tags/v0.2.0' })
  reject(/Tag points to another commit/, { GITHUB_REF: 'refs/tags/v0.1.0' })
  git('tag', '-fa', 'v0.1.0', '-m', 'Candidate')
  accept('refs/tags/v0.1.0')

  write('out/' + archive + '.sha256', 'incorrect\n')
  reject(/Consumer checksum mismatch/)
  for (const changed of [{ gtkSmoke: 'failed' }, { commit: '0'.repeat(40) }, { sha256: '0'.repeat(64) }]) {
    pack(files, changed)
    reject(/Invalid GTK receipt/)
  }
  pack(files.slice(1))
  reject(/Unexpected package contents/)
  write('package/client.exe', 'unrelated')
  pack([...files, 'client.exe'])
  reject(/Unexpected package contents/)
  write('package/src/index.js', 'export const value = 0\n')
  pack()
  reject(/index.js differs from Git/)
  write('out/other.tgz', 'extra')
  reject(/Unexpected release inputs/)
  console.log('PASS package-only release for PR and annotated tag, including rejected mismatches')
} finally {
  rmSync(root, { recursive: true, force: true })
}
