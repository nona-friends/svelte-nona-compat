# svelte-nona-compat

Build a native GTK window from a Svelte 5 component. The package bundles the
component with Svelte 5.53.7 and maps its controls to Nona's `nona:gui`.
Your compiled program runs without Node.js or a browser.

## Install v0.1.0

Download the [package](https://github.com/nona-friends/svelte-nona-compat/releases/download/v0.1.0/svelte-nona-compat-0.1.0.tgz)
and [SHA-256 checksum](https://github.com/nona-friends/svelte-nona-compat/releases/download/v0.1.0/svelte-nona-compat-0.1.0.tgz.sha256)
from [GitHub Releases](https://github.com/nona-friends/svelte-nona-compat/releases/tag/v0.1.0).
Put both files in your project directory. Verify the archive before installing it.

```sh
sha256sum -c svelte-nona-compat-0.1.0.tgz.sha256 &&
npm install --save-exact svelte@5.53.7 ./svelte-nona-compat-0.1.0.tgz
```

The example targets Linux x86-64 with GTK 4 (`libgtk-4-1` on Ubuntu 24.04).
The build requires Node.js 22.22.3 or later (CI uses 26.9.0), npm and the
[Nona 0.38.0 SDK](https://github.com/nona-friends/nona/releases/tag/v0.38.0)
with `nona` on your `PATH`.

## Build from source

Save the counter as `App.svelte`.

```svelte
<script>
  let n = $state(0)
</script>
<button onclick={() => n = n + 1}>Count {n}</button>
```

Create `entry.js` to open the window.

```js
import App from './App.svelte'
import { mount } from 'svelte-nona-compat'

mount(process.getBuiltinModule('nona:gui'), App, {
  title: 'Clicks', width: 480, height: 240
})
```

Create `build.mjs` to compile the component and bundle its runtime.

```js
import { bundle } from 'svelte-nona-compat/build'

await bundle('entry.js', 'app.js')
```

Compile and run the program in a desktop session.

```sh
node build.mjs
nona build app.js --target linux-x64 -o app
./app
```

The button starts at **Count 0**. Click it once to see **Count 1**.
For the repository's separate GTK integration fixture, see the
[test project build instructions](https://github.com/nona-friends/svelte-nona-compat/blob/v0.1.0/docs/test-project.md#build-from-source).

## API and supported components

- `bundle(entry, outfile, aliases = {}, options = {})` from
  `svelte-nona-compat/build` returns the esbuild result asynchronously.
  Use `aliases` to map import paths. The default output is a standalone
  script. Set `nativeModule: true` for an ES module that imports `nona:ffi`.
- `mount(gui, Component, options)` from `svelte-nona-compat` opens one window.
  Set `title`, `width` and `height` in the options. Pass component properties
  in `props`. The returned handle has an idempotent `unmount()`. Closing the
  window also runs cleanup.
- For native dialogs and shortcuts, supply a props factory such as
  `props: ({ chooseFile, chooseFolder, addShortcut }) => ({ chooseFile, chooseFolder, addShortcut })`.
  Once the window is open, `await chooseFile({ title: 'Open' })` and
  `await chooseFolder({ title: 'Destination' })` return a path or `null`
  on dismissal. `addShortcut(keyval, modifiers, handler)` returns a function
  that removes the shortcut.

Use a single root per component. Nest components in `div` columns and
`section` rows. Use `p` and `span` for labels, `button` with `onclick` for
actions, and `input` or `textarea` with `value` and `oninput` for editing.
Read `event.target.value` in input handlers. Use static `type="password"`
for masked input and static `readonly` for a read-only text area.

The renderer supports `$props`, `$state`, `$derived`, `$effect` and updates
from asynchronous handlers. Switch panels with `hidden={condition}`.
Hiding a panel removes its widgets from layout and keyboard navigation
while retaining Svelte state. General DOM APIs, CSS, structural blocks
such as `{#if}` and `{#each}`, transitions, hydration and SvelteKit routing
are outside this subset. Keep the pinned Svelte version because the build
uses compiler internals.

## Optional PNG support on Linux

Pass trusted PNG bytes as a `Uint8Array` in `props: { bytes }`. This component
opens the image once and releases its handle on teardown.

```svelte
<script>
  import { openPng } from 'svelte-nona-compat/image'
  let { bytes } = $props()
  const image = openPng(bytes)
  $effect(() => () => image.dispose())
</script>
<div class="workspace">
  <img src={image.src} alt="Map of the route" fit="contain" />
</div>
```

For an entry point using `svelte-nona-compat/image`, change the bundle call
to `await bundle('entry.js', 'app.js', {}, { nativeModule: true })` and
compile with `nona build app.js --module --target linux-x64 -o app`.

`openPng(bytes)` returns a process-local `src` and an idempotent `dispose()`.
Only live image handles can supply a new source. Paths and URLs are rejected.
Keep the handle until the image is replaced or no longer needed.
An empty source removes the widget. Width and height accept `fill` (the
default) or positive integer sizes up to 1,048,576.

The decoder requires glibc, Cairo, writable `/dev/shm` and access to
`/proc/self/fd`. Limits are 36 MiB of PNG data, 8,192 pixels per side and
16,777,216 pixels total.

[Release notes](https://github.com/nona-friends/svelte-nona-compat/blob/v0.1.0/CHANGELOG.md)
· [Source](https://github.com/nona-friends/svelte-nona-compat/tree/v0.1.0)
