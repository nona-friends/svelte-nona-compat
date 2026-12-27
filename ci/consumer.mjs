import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// Use a separate project outside this checkout so missing files or dependencies
// cannot be supplied by the renderer's source tree.
const dir = mkdtempSync(join(tmpdir(), 'svelte-nona-'))
const { name, version } = JSON.parse(readFileSync('package.json'))
const archive = name + '-' + version + '.tgz'
const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
  stdio: 'inherit', cwd: dir, windowsHide: true
})

try {
  npm('pack', '--ignore-scripts', '--silent', resolve('.'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module', private: true }))
  npm('install', '--no-audit', '--no-fund', '--ignore-scripts', './' + archive)
  const examples = readFileSync('README.md', 'utf8').replaceAll('\r', '')
    .split('```svelte\n').slice(1).map(block => block.split('```')[0])
  writeFileSync(join(dir, 'App.svelte'), examples[0])
  writeFileSync(join(dir, 'entry.js'), `
    import App from './App.svelte'
    import { mount } from 'svelte-nona-compat'
    mount(process.getBuiltinModule('nona:gui'), App, { title: 'Clicks', width: 480, height: 240 })
  `)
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
    await bundle('photo.js', 'photo-native.js', {}, { nativeModule: true })
  `)
  execFileSync(process.execPath, ['build.mjs'], { stdio: 'inherit', cwd: dir, windowsHide: true })
  if (!readFileSync(join(dir, 'app.js'), 'utf8').includes('nona:gui')) throw new Error('Missing native entry')
  const photo = readFileSync(join(dir, 'photo-native.js'), 'utf8')
  if (!photo.includes('nona:ffi') || !photo.includes('mkostemp')) throw new Error('Missing image module')
  copyFileSync(join(dir, archive), resolve('out', archive))
  const digest = createHash('sha256').update(readFileSync(join(dir, archive))).digest('hex')
  writeFileSync(resolve('out', archive + '.sha256'), digest + '  ' + archive + '\n')
  console.log('PASS clean install and both README builds', archive)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
