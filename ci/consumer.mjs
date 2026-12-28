import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Use a separate project outside this checkout so missing files or dependencies
// cannot be supplied by the renderer's source tree.
const dir = mkdtempSync(join(tmpdir(), 'svelte-nona-'))
const { name, version } = JSON.parse(readFileSync('package.json'))
mkdirSync('out', { recursive: true })
const archive = name + '-' + version + '.tgz'
const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  stdio: 'inherit', cwd: dir, windowsHide: true
})

try {
  npm('pack', '--ignore-scripts', '--silent', resolve('.'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module', private: true }))
  npm('install', '--no-audit', '--no-fund', '--ignore-scripts', './' + archive, 'svelte@5.53.7')
  const installed = join(dir, 'node_modules', name)
  const project = createRequire(join(dir, 'package.json'))
  const renderer = createRequire(join(installed, 'package.json'))
  assert.equal(project.resolve('svelte'), renderer.resolve('svelte'))
  assert.equal(project('svelte/package.json').version, '5.53.7')
  const readme = readFileSync(join(installed, 'README.md'), 'utf8').replaceAll('\r', '')
  const examples = readme
    .split('```svelte\n').slice(1).map(block => block.split('```')[0])
  writeFileSync(join(dir, 'App.svelte'), examples[0])
  const entry = readme.split('```js\n')[1].split('```')[0]
  assert.ok(entry.includes("title: 'Clicks'"))
  writeFileSync(join(dir, 'entry.js'), entry)
  writeFileSync(join(dir, 'smoke-entry.js'), entry.replace("title: 'Clicks'", "trace: true, title: 'Clicks'"))
  writeFileSync(join(dir, 'Photo.svelte'), examples[1])
  writeFileSync(join(dir, 'photo.js'), `
    import Photo from './Photo.svelte'
    import { mount } from 'svelte-nona-compat'
    export function show(bytes) {
      return mount(process.getBuiltinModule('nona:gui'), Photo,
        { title: 'Photo', width: 480, height: 240, props: { bytes } })
    }
  `)
  writeFileSync(join(dir, 'build.mjs'), `
    import { bundle } from 'svelte-nona-compat/build'
    await bundle('entry.js', 'app.js')
    await bundle('smoke-entry.js', 'smoke.js')
    await bundle('photo.js', 'photo-native.js', {}, { nativeModule: true })
  `)
  execFileSync(process.execPath, ['build.mjs'], { stdio: 'inherit', cwd: dir, windowsHide: true })
  if (!readFileSync(join(dir, 'app.js'), 'utf8').includes('nona:gui')) throw new Error('Missing native entry')
  assert.ok(!readFileSync(join(dir, 'app.js'), 'utf8').includes('nona:ffi'))
  const photo = readFileSync(join(dir, 'photo-native.js'), 'utf8')
  if (!photo.includes('nona:ffi') || !photo.includes('mkostemp')) throw new Error('Missing image module')
  copyFileSync(join(dir, 'smoke.js'), resolve('out', 'consumer.js'))
  copyFileSync(join(dir, archive), resolve('out', archive))
  const digest = createHash('sha256').update(readFileSync(join(dir, archive))).digest('hex')
  writeFileSync(resolve('out', archive + '.sha256'), digest + '  ' + archive + '\n')
  console.log('PASS clean install and both README builds', archive)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
