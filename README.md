# svelte-nona-compat

This preview compiles the [Hugging Face Chat UI branch picker](client/README.md)
with Svelte 5.53.7 and [Nona 0.38.0](https://github.com/nona-friends/nona/releases/tag/v0.38.0).
Navigate alternatives, switch between two local conversations and save a draft
as a new reply. The session is offline and makes no calls to a model or server.

## Try the client

On Ubuntu 24.04 x86-64 install GTK 4 and fonts. Download the
`client-linux-x64` artifact from a successful [native check](https://github.com/nona-friends/svelte-nona-compat/actions/workflows/native.yml),
unzip it and run these commands in the extracted directory.

```sh
tar xzf client-linux-x64.tar.gz
sha256sum -c SHA256SUMS
./native
```

The executable needs no Node.js, browser or developer tools. The optional
`--trace` argument logs visible text, including drafts, for the CI fixture.

## Build from source

Use Node.js 26.9.0 for the build, npm and the published Linux x64 Nona 0.38.0
SDK on PATH. Only the last two commands require the SDK or GTK.

```sh
npm ci
npm run prepare:client
npm test
nona build out/client.js --target linux-x64 -o out/native
./out/native
```

The preparation step verifies the pinned upstream files and Apache 2.0
license. `npm test` builds both entries, drives the compiled components
through an in-memory GUI and checks editor identity, independent drafts,
navigation, insertion and cleanup. The same `out/probe.js` can be compiled
for Windows x64 as a headless check. The hosted workflow builds the pinned
Nona source compiler, drives GTK under Xvfb and saves screenshots, process
logs and a checksummed archive.

## Use the renderer

Run `npm pack` to make a local package. Install the archive in a consumer
and write a single-root component such as `App.svelte`.

```svelte
<script>
  let n = $state(0)
</script>
<button onclick={() => n = n + 1}>Count {n}</button>
```

In `entry.js`, import `App` from `./App.svelte` and `{ mount }` from
`svelte-nona-compat`. Call
`mount(process.getBuiltinModule('nona:gui'), App, { title: 'Clicks', width: 480, height: 240 })`.
The returned handle exposes an idempotent `unmount()`. In a build script,
import `{ bundle }` from `svelte-nona-compat/build` and call
`await bundle('entry.js', 'app.js')`. Compile the resulting script with Nona.

The package uses the pinned Svelte compiler and Svelte's reactivity
runtime from the same release. The build converts static template literals
to trees. The host implements their traversal and connects individual native
events to compiled handlers. Supported cases include nested single-root
components, props, state, derived values, text, buttons, single-line inputs
and fixed row/column layouts. The preview assumes synchronous event-driven
updates. General DOM, CSS, hydration, structural blocks, transitions and
SvelteKit routing are outside this subset. Compiler internals can change
between releases.
