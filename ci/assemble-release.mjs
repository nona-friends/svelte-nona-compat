import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const git = (...args) => execFileSync('git', args)
const sha256 = data => createHash('sha256').update(data).digest('hex')
const { GITHUB_REF: ref, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env
const commit = git('rev-parse', 'HEAD').toString().trim()
assert.equal(process.env.GITHUB_SHA, commit, 'Checkout does not match GITHUB_SHA')
assert.equal(repo, 'nona-friends/svelte-nona-compat')
assert.match(run, /^[1-9]\d*$/)

const metadata = git('show', commit + ':package.json')
assert.ok(metadata.equals(readFileSync('package.json')), 'Local package.json differs from Git')
const pkg = JSON.parse(metadata)
assert.equal(pkg.name, 'svelte-nona-compat')
assert.equal(pkg.version, '0.1.0')
assert.equal(pkg.private, true)
assert.deepEqual(pkg.files, ['src', 'README.md'])
if (ref?.startsWith('refs/tags/')) {
  assert.equal(ref, 'refs/tags/v' + pkg.version, 'Unexpected release tag')
  assert.equal(git('rev-parse', ref + '^{commit}').toString().trim(), commit, 'Tag points to another commit')
} else {
  assert.match(ref, /^refs\/(pull\/[1-9]\d*\/merge|heads\/.+)$/)
}

const archive = pkg.name + '-' + pkg.version + '.tgz'
const sidecar = archive + '.sha256'
const receipt = 'consumer-receipt.json'
assert.ok(lstatSync('out').isDirectory())
const inputs = readdirSync('out', { withFileTypes: true })
assert.deepEqual(inputs.map(file => file.name).sort(), [archive, sidecar, receipt].sort(), 'Unexpected release inputs')
assert.ok(inputs.every(file => file.isFile()), 'Only regular input files are allowed')
const bytes = readFileSync('out/' + archive)
const digest = sha256(bytes)
const checksum = digest + '  ' + archive + '\n'
assert.equal(readFileSync('out/' + sidecar, 'utf8'), checksum, 'Consumer checksum mismatch')
const smoke = JSON.parse(readFileSync('out/' + receipt, 'utf8'))
assert.deepEqual(smoke, { archive, sha256: digest, commit, gtkSmoke: 'passed' }, 'Invalid GTK receipt')

// Inspect the exact consumer archive in memory. Never unpack its paths into the checkout.
const files = git('ls-tree', '-r', '--name-only', commit, '--', 'src').toString().trimEnd().split('\n')
for (const file of files) assert.match(file, /^src\/[a-zA-Z0-9_-]+\.m?js$/)
files.push('package.json', 'README.md')
// GNU tar on the Ubuntu runner can also scan past end markers for extra entries.
const options = process.platform === 'linux' ? ['--ignore-zeros'] : []
const tar = (...args) => execFileSync('tar', [...options, ...args], { input: bytes })
const entries = tar('-tzf', '-').toString().split(/\r?\n/).slice(0, -1)
assert.deepEqual(entries.sort(), files.map(file => 'package/' + file).sort(), 'Unexpected package contents')
const listing = tar('-tvzf', '-').toString().split(/\r?\n/).slice(0, -1)
assert.ok(listing.length === files.length && listing.every(line => line.startsWith('-')), 'Only regular package files are allowed')
for (const file of files) {
  const packed = tar('-xOzf', '-', 'package/' + file)
  assert.ok(packed.equals(git('show', commit + ':' + file)), file + ' differs from Git')
}

const manifest = {
  package: pkg.name, version: pkg.version, source_commit: commit, ref,
  workflow: 'https://github.com/' + repo + '/actions/runs/' + run,
  peerDependencies: pkg.peerDependencies,
  archive, sha256: digest, gtkSmoke: smoke.gtkSmoke
}
const assets = {
  [archive]: bytes,
  [sidecar]: checksum,
  'manifest.json': JSON.stringify(manifest, null, 2) + '\n'
}
mkdirSync('release', { recursive: true })
assert.ok(lstatSync('release').isDirectory())
assert.deepEqual(readdirSync('release'), [], 'Release directory must be empty')
const sums = Object.keys(assets).sort().map(file => sha256(assets[file]) + '  ' + file + '\n')
for (const [file, contents] of Object.entries(assets)) writeFileSync('release/' + file, contents, { flag: 'wx' })
writeFileSync('release/SHA256SUMS', sums.join(''), { flag: 'wx' })
console.log('PASS verified consumer release', archive, digest)
