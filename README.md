# svelte-nona-compat

This preview compiles a [Hugging Face Chat UI client](client/README.md)
with Svelte 5.53.7 and [Nona 0.38.0](https://github.com/nona-friends/nona/releases/tag/v0.38.0).
Connect to a Chat UI deployment, find and rename conversations, edit a question,
retry an answer, attach files or start a new chat. The [compatibility matrix](docs/compatibility.md)
tracks the remaining work, including OIDC login, file previews, tool authorization and model configuration.

Use [Account](client/README.md#account) to inspect the connected profile,
check guest permissions, switch to read-only API access, disconnect locally
or sign out of a Chat UI session. The [GTK test](ci/account.sh) uses
disposable profiles and synthetic credentials on a local server.

Use [Share](client/README.md#share-a-conversation) to create a public link,
open a link on the same deployment or import a shared chat. A link opens
the selected branch. **All branches are public**, including saved files,
tool output and the system prompt. [GTK checks](ci/sharing.sh) use two
disposable sessions on an isolated local service.

![Read-only branch preview with navigation and an explicit import button](docs/shared-preview.png)

When you reopen a chat during generation, the client [follows the same
reply](client/README.md#resume-a-reply) from the last saved event. The
[GTK reconnect test](ci/replay.sh) interrupts the connection, restarts
the client and checks the server log for duplicate submissions.

![An in-progress reply after reconnection, with an unsent draft in the composer](docs/replay.png)

Open [Models](client/README.md#model-directory) to find a model, inspect
providers and capabilities or start a single conversation. You can save
a default for future chats and separately replace a retired model in an
existing conversation. The [GTK test](ci/models.sh) checks both changes,
server refusals, draft retention and the original reply's model after restart.

![Model directory with two models from a local Chat UI test service](docs/model-list.png)

Open [History](client/README.md#conversation-history) to filter all pages
by title. Select **Search messages** to find text across every branch and
open the matching reply. The client reads each chat in turn and keeps the
search phrase on this device. The [search check](ci/search.sh) covers an
older branch, a changed message, cancellation and a long reply.

![A matching message from a hidden branch in the GTK client](docs/message-search.png)

The timestamp and ID distinguish conversations with identical names.
The [GTK test](ci/history.sh) checks overlapping pages, draft restoration,
single and bulk deletion, cancellation, server errors and restart.

![Two matching conversations in the native history panel](docs/history-list.png)

Use [Files](client/README.md#files-and-exports) to save a conversation with
all its branches or an attachment on the selected branch. Administrators
can also request an account ZIP on deployments that allow data export.
The [GTK scenario](ci/downloads.sh) compares the bytes saved on disk after
a restart with those served over HTTP by a controlled test deployment.

![Saving an attachment from a conversation in GTK](docs/attachment.png)

Use [Settings](client/README.md#profile-settings) to save the default model,
system prompts, streaming mode and other preferences on the server. The
[GTK settings test](ci/settings.sh) verifies the model and prompt in a new
conversation after a restart with the same guest cookie. It then restores
the model default and checks that unrelated preferences survived.

![Editing a guest profile on a local Chat UI deployment](docs/preferences.png)

Select a configured [MCP server](client/README.md#tools) for a conversation,
follow progress and inspect the saved result. The GTK test uses a separate
loopback MCP service. It verifies the original result after restart and
checks that disabling the server keeps it out of the next turn.

![The GTK client after editing a question and receiving a new branch](docs/edited.png)

![A tool result recovered in the native chat window](docs/tools.png)

The [network check](ci/network.sh) passed on Ubuntu 24.04 in WSL 1 with GTK
4.14.5 and Nona 0.38.0. A separate [test service](ci/fixture.py) checks the
session cookie, model, parent and stop point. It waits for GTK to show the
first token before finishing the reply. It checks HTTP 503 recovery, a
rename and both forms of branch creation. After a restart it reads the new
branch, the retry and the original reply from the native text view.
It also chooses a UTF-8 document in GTK, changes the source file and verifies
that the original bytes and saved attachment reference reach the service.
This service uses synthetic data. Actual model inference and the upstream
deployment need separate verification.

For native dialogs, pass `props: ({ chooseFile, chooseFolder }) => ({ chooseFile, chooseFolder })`
to `mount`. In a button handler, `await chooseFile({ title: 'Open a document' })`
or `await chooseFolder({ title: 'Destination' })` returns a local path or
`null` on dismissal. A plain props object still works.

## Earlier offline check

The check selected the second answer, entered `Walk to the market.`, switched to another conversation and returned. It saved the recovered draft as a fourth answer and verified both directions of the original branch picker. The new answer and its counter are visible below.

![Chat UI's native branch editor on Ubuntu with GTK 4](docs/gtk.png)

On December 27, 2026, the headless interaction test passed under Node.js
22.22.3 and as a Nona Windows x64 executable. The GUI was cross-compiled
with Node.js 26.9.0 and [Nona source at 3a78512](https://github.com/nona-friends/nona/tree/3a785121c27273241c9b92d2efe42c8dbde96958).
On Ubuntu 24.04 in WSL 1, the [interaction script](ci/scenario.sh)
passed with GTK 4.14.5, Xvfb, Openbox and xdotool. Alt+F4 closed the window
once and the process exited successfully. The screenshot and ELF digest
refer to this local run. Hosted checks have their own logs.

Local ELF SHA-256 is `5a8f0711ac62978818cc42add6079cb0e47e8c27ba9c8f23503cf45abd5ec08b`.

## Try the client

On Ubuntu 24.04 x86-64 install GTK 4 and fonts. Download the
`client-linux-x64` artifact from a successful [native check](https://github.com/nona-friends/svelte-nona-compat/actions/workflows/native.yml),
unzip it and run these commands in the extracted directory.

```sh
sha256sum -c client-linux-x64.tar.gz.sha256
tar xzf client-linux-x64.tar.gz
sha256sum -c SHA256SUMS
./native
```

The executable needs no Node.js, browser or developer tools.
Start with `./native --server https://your-chat-ui.example.org` to prefill the
server or `./native --demo` for the offline editor. Use `--trace` only with
the demo or synthetic test service. It can log drafts and conversations.

## Build from source

Use Node.js 26.9.0 for the build, npm and the published Linux x64 Nona 0.38.0
SDK on PATH. Only the last two commands require the SDK or GTK.

```sh
npm ci
npm run prepare:client
npm test
npm run test:consumer
nona build out/client.js --target linux-x64 -o out/native
./out/native
```

The preparation step verifies the pinned upstream files and Apache 2.0
license. `npm test` builds both entries, drives the compiled components
through an in-memory GUI and checks editor identity, independent drafts,
navigation, insertion, asynchronous updates and cleanup. It also tests the
API client over loopback HTTP. `npm run test:consumer` installs the package
in a fresh project and builds the README example. The same `out/probe.js` can be compiled
for Windows x64 as a headless check. The hosted workflow builds the pinned
Nona source compiler, drives GTK under Xvfb and saves screenshots, process
logs and a checksummed archive.

## Use the renderer

Download `compat-package` from the same successful run, unpack it and
check `sha256sum -c svelte-nona-compat-*.tgz.sha256`. The tarball is the one
installed and tested in a fresh project by CI.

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
(including static `type="password"` with a masked value omitted from view traces),
text areas and fixed row/column layouts. Use `hidden={condition}` to switch
between mounted Svelte panels. Hidden widgets leave the native layout and
the tab order. Revealing the panel rebuilds the controls from current state
and reconnects the listeners. Templates update after events,
timers and asynchronous work. General DOM, CSS, hydration, structural blocks, transitions and
SvelteKit routing are outside this subset. Compiler internals can change
between releases.
