# Chat UI desktop compatibility

The target is the Svelte frontend of [Hugging Face Chat UI at d5bc26d](https://github.com/huggingface/chat-ui/tree/d5bc26d235f2f4c887d401201557d997830e82cf).
This is a source inventory and acceptance plan for the native application. Each
source link below points to that revision. A listed route establishes what the
server exposes. A UI control requires separate evidence from a component or page.

**Connected preview.** The [native window](../client/Live.svelte) now handles varying
message counts, pages, active paths, existing forks, drafts, model selection for
new chats, multipart sends, incremental JSONL replies and a separate stop request.
The [GTK network scenario](../ci/network.sh) uses an isolated [HTTP service](../ci/fixture.py)
with synthetic replies and server-side history retained across client restarts.
On the second launch the server requires the original session cookie. The test
copies the original reply, its retry and the branch created from an edited
question out of the actual text view with trace disabled. It also exercises
rename, case-insensitive title search, empty results, draft restoration
and HTTP 503 recovery. Search filters titles locally across history pages.

**Account, partial.** The [native panel](account.png) shows deployment
information, identity and effective admin status. The [GTK check](../ci/account.sh)
uses [disposable accounts](../ci/accounts.py) on loopback. It reads the draft
after a failed token check, switches identities with the same conversation
ID and verifies a clean draft. It exercises local disconnect, cancellation,
a refused logout, an uncertain logout, an expired profile on first panel open,
confirmed logout and a guest reconnect. [API tests](../client/account.test.mjs)
check the user and feature contracts, bearer restrictions, malformed data
and logout redirection. The [hosted check](../ci/upstream.sh) also targets
the pinned server's guest endpoints. Its outcome is pending. Browser OIDC,
return paths, identity provider state and signed-in upstream tests remain open.

**Message search.** The [GTK check](../ci/search.sh) scans nine chats on
two overlapping pages. It opens the seventh hit in an earlier branch, checks
the exact transcript and draft, and reads text around a match after 15,000
characters. It also checks a disconnected read after Cancel, a 503 during the
scan, a changed message and a [second run without trace](message-search.png).
[Unit checks](../client/search.test.mjs) cover Unicode, literal matches and
page boundaries. The [API check](../client/api.test.mjs) loads a 9 MiB reply
and rejects a declared response over 32 MiB. Verification against the pinned
deployment with a [seeded MongoDB conversation](../ci/live-gtk.sh) is pending.

The GTK scenario selects a local UTF-8 document, removes it, attaches it
again, switches chats and overwrites the file before sending. The service
checks the original multipart bytes and requires a hash reference when
editing the question. The restarted process displays the saved filename.
[Attachment tests](../client/attachments.test.mjs) also cover the model's
image permissions, metadata validation and multipart encoding. Drag and
drop, the full upstream upload limit and visual model inference remain open.
The [API tests](../client/api.test.mjs) also check error handling and malformed
branches. These flows are partial. The table records the original baseline.
Live account access, upstream deployment, model inference and the other user
flows still need independent evidence.

**Attachment previews, partial.** The [GTK scenario](../ci/preview.sh)
uses [generated files](../ci/preview.py) on a loopback service. It rejects
altered text, cancels a delayed read, pages through UTF-8 text and closes
the viewer with Escape. It replaces both local originals after selection,
checks the draft snapshots and removes one without changing the saved
chat. [Pixel checks](../ci/preview_pixels.py) sample the [native viewer](preview.png)
with a PNG, a JPEG with embedded orientation and a local JPEG, including
zoom and pan. The second launch checks clipboard text and image pixels
without trace. This exercises the GTK client separately from model inference.

The [preview tests](../client/preview.test.mjs) cover active branches,
session restrictions, response size and type, malformed UTF-8, invalid
image containers, dimensions, cancellation and hash mismatches.
The [renderer probe](../probe.js) checks image replacement, accessible
names, hidden widgets, shortcut removal and release of old sources.
The [Linux build](../README.md#build-from-source) uses `--module` for
`openPng` and builds the [GdkPixbuf helper](../client/image.c) with
`bash ci/image.sh`. The [archive check](../ci/archive.sh) verifies both
executables. The GTK tests also require Pillow (`python3-pil` on Ubuntu).
With the checked desktop build and `out/SHA256SUMS` in place, use
`SCENARIO=preview bash ci/desktop.sh` to run just this scenario under Xvfb.
The [desktop workflow](../.github/workflows/native.yml) lists the X11 tools.

**Sharing, partial.** The [GTK check](../ci/sharing.sh) copies a branch
link between two isolated accounts on a controlled server, verifies the
[read-only view](shared-preview.png), switches branches, checks a refused
import, preserves a private draft and restores both branches after restart.
The fixture also simulates HTTP 500 after publication. [API tests](../client/sharing.test.mjs)
cover deployment boundaries, stale snapshots, release of the write lock,
previous imports and missing branches. [Hosted verification](../ci/live-gtk.sh)
uses disposable Chat UI guests, an isolated MongoDB and a synthetic fork.
Hosted results remain pending. Check uploads across deployments, unstable
legacy IDs, login redirects and automatic import for signed-in recipients
against the [original share dialog][u20] and [recipient page][u22].

**Reply recovery, partial.** [GTK replay](../ci/replay.sh) verifies an
[active reply](replay.png) after restart, a second connection reset, exact
event cursors, a retained draft, a refused subscription and stopping an
existing turn. It also checks an empty placeholder returned after a turn
has already ended. An interrupted submission recovers by generation ID. The
server counts a single POST for that message. [Transport tests](../client/replay.test.mjs)
exercise split UTF-8, skipped and repeated sequences, terminal events,
initial writer registration and delayed final persistence. The [hosted
check](../ci/live-gtk.sh) pauses CPU generation twice to compare the native
transcript with server snapshots and the MongoDB event log. Hosted results
are still required. Cross-chat activity and extended waits need further coverage.

**Model directory, partial.** The [GTK scenario](../ci/models.sh) searches
six models, pages through [cards](model-list.png), inspects provider and
capability data, changes the profile default and separately replaces an
unavailable model. A disposable server account retains the replacement
and previous reply's producer after restart. The test checks two 503s,
confirmation cancellation, retained drafts and a one-off conversation
with another model. [API tests](../client/model-api.test.mjs) cover
read-only sessions, unconfirmed writes, changed conversations and parked
turns. The [hosted scenario](../ci/live-gtk.sh) needs independent evidence
on upstream Chat UI with MongoDB. Complete provider routing, model examples
and replacement on a real deployment remain open.

**History and removal, partial.** The [history scenario](../ci/history.sh)
reads two overlapping pages, distinguishes [equal titles](history-list.png)
by ID, restores a draft and tests [single](history-confirm.png) and bulk
confirmations in a disposable session. A 503 precedes a rejected write.
A separate 500 follows a committed deletion. The restarted client sees
the surviving conversations and then an empty history after bulk removal.
[API tests](../client/api.test.mjs) check read-only sessions, date cutoffs,
duplicate IDs across pages and missing acknowledgements. The hosted
[readback](../ci/check_history.py) still needs a successful run against
the pinned server. Managed sessions, concurrent edits and comparison with
the upstream sidebar remain open.

**Tool selection and results.** The [GTK scenario](../ci/network.sh) checks
model preference overrides and configured server selection. The controlled
Chat UI service invokes a separate [MCP endpoint](../ci/mcp_fixture.py) over
loopback HTTP. A progress receipt gates the call. The test reads the same
unique [tool result](tools.png) from the native transcript after restart
without a second call. [Selection tests](../client/tools.test.mjs) cover
retries, disabled choices, ambiguous names and session isolation.
[Rendering tests](../client/tool-display.test.mjs) cover failure, progress
and preview limits. Custom servers, OAuth and full tool views remain open.

**Requests for input, partial.** The [native form](../client/Question.svelte)
handles requests on the selected branch from saved messages, a live reply
or a replay. The client uses the pinned [answer validator][u100].
[Form tests](../client/elicitation.test.mjs) cover defaults, formats, limits,
alternative choices, expiry and matching a resolution to its request.
[HTTP tests](../client/answers.test.mjs) exercise answer bodies, conflicts,
invalid receipts and a continuation that only the issuing session can use once.

The [GTK scenario](../ci/questions.sh) uses an [isolated HTTP fixture](../ci/questions.py).
It asks for a route, [reviews the values](questions.png), simulates an
earlier answer and expects one continuation of the original message.
After restart it checks the saved result. It also declines a simulated
assistant question received over SSE, dismisses a URL without visiting it
and answers a tool while the original message request is still open.
Run `SCENARIO=questions bash ci/desktop.sh` with the desktop build and
checksums in place. A separate conversation tests recovery after HTTP 503.
Only a manual refresh and a second confirmation can obtain a new receipt.

The [hosted check](../ci/check_questions.mjs) seeds a pending form for a
fresh guest, sends the reviewed value through the pinned Chat UI handler
and checks MongoDB before and after submission. A change to an earlier
message verifies the client's fresh read. This check still needs hosted
evidence. The seeded form has no active producer. Live MCP input with
the upstream tool service and ML Assistant integration remain open.

**Files and exports, partial.** The [GTK check](../ci/downloads.sh) saves
a branching conversation trace, an [attachment](attachment.png) and an
[administrator ZIP](archive.png) from a controlled HTTP service. It tests
the native folder chooser, refusal to overwrite, denied export and private
permissions. It compares saved bytes and opens the ZIP after restart.
[Download tests](../client/downloads.test.mjs) exercise limits and malformed
responses. The [upstream scenario](../ci/live-gtk.sh) includes trace and
attachment checks against the pinned deployment. It still requires a
successful hosted run. Independent administrator export, large files and
comparison with the upstream browser UI remain open.

**Profile settings, partial.** The [GTK check](../ci/settings.sh) edits the
[selected model, prompt and streaming mode](preferences.png). The service
checks the complete updated document, then requires the same cookie after
restart. Creating a new chat sends the saved prompt. Resetting it restores
the model default. [API checks](../client/settings.test.mjs) exercise
conflicts, partial server snapshots, readback, guest and signed-in sessions.
The [hosted test](../ci/check_settings.py) also checks the stored system
message on the pinned server. Hosted results are tracked separately. Theme,
device feedback, paste behavior, examples, artifacts, billing, concurrent
writes during a save and provider parity still need work.

**Upstream integration check.** The hosted [upstream job](../.github/workflows/native.yml)
extracts the archive produced by the desktop job, verifies it and starts
[Chat UI at the pinned revision](https://github.com/huggingface/chat-ui/tree/d5bc26d235f2f4c887d401201557d997830e82cf)
with a fresh MongoDB service. The isolated [CPU inference endpoint](../ci/inference.py)
loads [SmolLM2-135M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/tree/12fd25f77366fa6b3b4b768ec3050bf629380bac)
from a fixed revision after checking the weight digest. Its model output is
decoded independently from generated token IDs. [The comparison](../ci/compare.py)
requires a prefix copied during generation, the full reply in GTK before and
after relaunch and matching messages retrieved from the Chat UI API.
It also checks the UTF-8 document in the model input, the saved hash and
the original bytes retrieved through the authenticated output route.
After the CPU scenario passes, a second conversation selects a deterministic
[tool provider](../ci/tool_provider.py) to exercise the pinned server's MCP
loop. The endpoint requires a server-only test header. The check compares
the MCP receipt, the provider's second round, the [saved updates](../ci/check_tools.py)
and the reopened native transcript. This second scenario tests tool routing
and persistence separately from the CPU inference check.
This is a test specification. Check the run on the exact PR commit for its
outcome. The model and server are test dependencies and stay out of the archive.

**Offline baseline.** The [local GTK scenario](../ci/scenario.sh) covers two
in-memory conversations, the original alternative picker, draft recovery and
adding a sibling. The [headless scenario](../client/check.js) and
[host probe](../probe.js) also exercise disabled actions, the entry name,
widget reuse and teardown. See the [recorded run](../README.md) and
[fixture scope](../client/README.md). The single-line 72-unit limit, manual
assistant replies, replacement chevrons and session IDs belong to the fixture.

**Reading the tables.** *Partial* means only the stated local behavior has
evidence. *Open* means the native behavior is unverified. Every check in the
last column is a proposed user test. An optional feature needs both a deployment
that exposes it and a check that it stays unavailable when disabled. The
tables make no claim of visual parity, live service access or accessibility
certification.

## First live milestone

Connect to a controlled Chat UI deployment with two existing conversations,
one with a fork before the last turn. Use the configured origin and base path,
keep its session and request the first page of history, then a selected thread.
Compare its title, author order, full active path, siblings and last reply with
the web client in the same account. Switch away and back. Repeat with an empty
history and an expired session. This can be demonstrated without generating
tokens, posting a message or changing anyone's data.

The native view must handle variable message counts and asynchronous updates.
The [current example](../client/App.svelte) addresses fixed positions in a
four-message path. [The conversation page][u1]
can start at a selected message, walk its ancestors and follow the last child at
each level. [buildSubtree][u2] by itself ends at the selected node.

## Session, history and navigation

| Area and upstream evidence | Native gap and service boundary | Acceptance check |
| --- | --- | --- |
| Startup · [layout loader][u3], [flags][u4] | Open. Load public config, user, flags, settings, models, history and configured MCP servers. | Start under a non-root base path. Check the configured app name, current identity, model and available controls. Restart with an unreachable server and recover without stale data. |
| Sign-in · [welcome][u5], [auth][u6], [callback][u7], [logout][u8] | Open. The deployment controls OIDC, session cookies and return paths. Sign-out uses POST. | Compare a guest-enabled deployment with a login-required one. Cancel login, retry, return to the requested chat and sign out. Another account must never see the first account's drafts or history. |
| History · [sidebar][u9], [list][u10] | Partial. The client reads pages by `p` and `hasMore`, displays the date range and time per row, filters titles and searches user and assistant text across branches. | Check the pinned deployment, date groups, stable navigation under server reordering and correct selection for identical titles. |
| Thread management · [actions][u11], [detail][u12], [application settings][u13] | Partial. Rename via PATCH, delete one or all via DELETE. Keep read-only restrictions. | In a disposable account cancel both confirmations, rename a thread, reject a title over 100 characters, delete it and refresh. Check bulk removal separately. |
| Branches · [picker][u14], [path selection][u1], [sibling insertion][u15] | Partial. Local leaf switching and insertion only. Server-backed forks may occur at a user or assistant message. | Open a link with `leafId`, change an interior branch, verify its descendants and both disabled ends. Switch back and confirm the original descendants. |
| Composer drafts · [draft store][u16], [thread page][u1] | Partial. Text and selected files stay in memory per conversation. Dashboard views and paper quotes remain open. | Switch between threads with different unfinished attachments. Preview each local snapshot, remove one and check the others. Check oldest-draft eviction after 21 nonempty drafts. |
| Home and incoming links · [home][u17], [link parameters][u18], [confirmation][u19] | Open. Handle model, prompt, attachment and MCP requests, plus the optional ML preset. | Open a text-prefill link, then a link with an untrusted attachment. Cancel the prompt and confirm no file was loaded or sent. Verify one-time handling after navigation. |
| Sharing · [share dialog][u20], [create][u21], [recipient][u22] | Open. The server creates the public snapshot. Signed-in recipients can import it through `conversations/import-share`. | Share a disposable branch, copy the link, open as guest and as a signed-in recipient. Verify the selected branch and view-only fallback when import fails. |
| Export · [share dialog][u20], [trace][u23], [account archive][u24] | Open. The share dialog offers a JSON trace and gated dataset push. The ZIP archive is a separately gated server endpoint. | Compare the saved JSON with a known trace. Test denied dataset access and a disposable authorized destination. Check ZIP availability separately without inferring a menu item. |

## Models, settings and account

| Area and upstream evidence | Native gap and service boundary | Acceptance check |
| --- | --- | --- |
| Discovery · [directory][u25], [selection][u26], [model service][u27] | Open. Browse model cards, search by name or ID, inspect tool, image and provider indicators. A model page posts a subscription request. | Search for a namespaced model, open it, start a chat, return to the directory and verify the selected model and badges. Test no matches. |
| Unavailable model · [chat][u28], [replacement][u29] | Open. A retired model can make a chat read-only. Replacement uses PATCH on the conversation route. | Open an old chat, choose a supported replacement, accept and reload. A rejected change must leave the original messages readable. |
| Per-model controls · [settings][u30], [effort][u31] | Open. Custom prompt and reset, example visibility, tool, image, reasoning and artifact overrides. Some capabilities are provider-controlled. | Change one model, reload, switch to a second model and check isolation. Exercise default, low, medium and high effort and a locked preset. |
| Provider and routing · [policies][u30], [response attribution][u32], [server routing][u33] | Open. The client selects a policy or provider. The server discovers compatible models, routes and reports the actual model. | Compare automatic, preferred, fastest, cheapest and a specific provider where available. Inspect the displayed model after a routed response. |
| Application preferences · [settings][u13], [settings API][u34], [privacy][u35] | Open. Light, dark or system theme, smooth or raw streaming, direct paste, device haptics, conditional sharing preference and privacy page. | Change each supported option, restart and verify behavior. Compare a long paste in both modes. Verify unavailable hardware and server-only settings do not imply successful activation. |
| Billing and eligibility · [billing settings][u13], [organizations][u36], [credit notice][u37] | Open. Personal, organization or resource-group selection depends on the signed-in user's entitlements. | Choose an available account, simulate a rejected change, verify rollback and confirm a 402 response displays a recoverable credit notice. |

## Composing, sending and reading

| Area and upstream evidence | Native gap and service boundary | Acceptance check |
| --- | --- | --- |
| New chat · [home][u17], [create][u38], [examples][u28] | Open. Start a chat with the chosen model and optional preprompt. Examples and follow-ups depend on the mode. | Choose an example where available, send once, confirm a single thread appears and its generated title survives reopening. |
| Keyboard and IME · [global shortcuts][u39], [input][u40], [message edit][u32] | Open. Multiline composer, Ctrl/Cmd+Shift+O for a new chat, Enter to send, Shift+Enter for a newline, Ctrl/Cmd+Enter to save an edit and Escape to cancel. | Compose with an IME, confirm a candidate without sending, insert a newline, then send once. Cancel an edit and verify the global shortcut stays inactive behind a modal. |
| Edit, retry and copy · [message][u32], [thread][u1] | Open. Edit a user message or retry an assistant answer to create a new branch. Copy is a system clipboard action. The local copy button only fills the entry. | Edit an earlier prompt, retry the answer and revisit both originals. Paste a copied answer into another application and check that hidden reasoning and artifact markup are excluded. |
| Initial response · [request][u41], [handler][u42], [events][u43] | Open. Decode a streamed JSON Lines response. Keep title, text, files, reasoning, tool updates, notices, routing and the final answer distinct. | Feed a response split inside UTF-8 and JSON tokens. Observe incremental text before completion and a final reply exactly once in both streaming modes. |
| Stop and failed turns · [thread][u1], [stop][u44], [recovery actions][u28] | Open. Escape while loading or the stop control contacts the server. Resume is conditional. A transport abort alone cannot confirm a successful stop. | Stop mid-answer, reopen and verify the retained prefix. Simulate a failed turn, check retry and eligible resume, then ensure an old stop cannot truncate a newer turn. |
| Reconnect · [replay][u45], [client reconnect][u46], [live watcher][u47], [activity feed][u48] | Open. A single-thread SSE subscription replays updates. A separate account-scoped feed tracks activity elsewhere. | Disconnect mid-reply, navigate to another chat, reconnect and return. Compare the final answer with a fresh load, with no duplicate suffix or stuck busy indicator. |
| Attachments · [picker][u40], [paste and drop][u28], [types][u49], [URL fetch][u50] | Partial. The native picker takes up to five local snapshots of 1 MiB each. PNG and JPEG uploads require a compatible model. Drop, clipboard and URL inputs remain open. | Add and remove each allowed type. Reject an unsupported image and an oversized file. Verify the selected contents after editing the source file. |
| Voice · [recorder][u51], [transcription][u52] | Open. A configured service converts audio to text. Its MIME allowlist covers WebM, Ogg, WAV, FLAC, MPEG and MP4 audio, with a 25 MiB limit. | Deny microphone access, cancel a recording, then transcribe a short consenting sample. Verify editable text and no duplicate send on failure. |
| Rich text · [renderer][u53], [parser][u54], [fallback][u55], [code][u56] | Open. Markdown, highlighted code, KaTeX with chemistry support and restricted multimedia HTML. | Open a response containing a table, fenced code, math and an incomplete block. Check safe readable fallback while streaming and exact code copy after completion. |
| Media and navigation · [message][u32], [lightbox][u57], [scroll controls][u28], [file response][u58] | Partial. **Files** previews draft snapshots and active-branch attachments. UTF-8 text is limited to 1 MiB. PNG and JPEG previews allow 8 MiB, 4,096 pixels per side and 8,388,608 pixels total. Inline media and transcript scroll controls remain open. | On the pinned deployment, open a saved image, check its orientation, zoom to 5×, pan and dismiss with Escape. Switch branches and check that a missing file leaves the chat readable. |
| Accessibility and layout · [dialogs][u59], [mobile navigation][u60], [suggestions][u61], [status][u62] | Partial. The probe checks one entry name and widget identity. Focus, dialog isolation, option selection and spoken status still need native evidence. | Using only a keyboard and a screen reader, inspect names and disabled state, open and dismiss a dialog, and hear suggestion status. Repeat in a narrow window with no obscured input. |

## Optional tools and previews

| Area and upstream evidence | Native gap and service boundary | Acceptance check |
| --- | --- | --- |
| MCP management · [manager][u63], [server card][u64], [configured list][u65], [selection][u66] | Open. Configured and custom servers, selection, health, OAuth authorization and disconnection depend on the deployment. | Add a disposable server, cancel authorization, reconnect, test health and disable it. Verify deselected tools stay out of the next request. |
| Reasoning and tool calls · [summary][u67], [details][u68], [event types][u43] | Open. Render ongoing steps, results, errors and collapsible history. The server invokes the tools. | Expand a completed reasoning and tool sequence. Compare arguments and results. Repeat with a tool failure and confirm the error stays visible after reload. |
| Requests for input · [form][u69], [question][u70], [response][u71] | Verification pending. The native panel offers form review, link inspection, acceptance, decline and dismissal in writable chats. Real ML Assistant sessions remain read-only. | On a disposable deployment, answer a blocking tool and a paused one. Reconnect after an answer from a second client and check for a single continuation. Confirm that expired requests and requests on another branch cannot be answered. |
| Artifacts · [formats][u72], [panel][u73], [links][u74] | Open. HTML, SVG, code, Markdown, React and Mermaid can have versioned output. Interactive previews require an isolation boundary. | Compare versions and diffs, download a known version, check wrap and fullscreen. Cancel an external link and verify no outside navigation occurs. |
| Annotation and deployment · [screenshot][u75], [deploy dialog][u76], [Spaces API][u77] | Open. Annotated previews attach to a draft. Publishing is an explicit authenticated operation for HTML, SVG, React and Mermaid. | Attach an annotated screenshot, cancel deployment and confirm no upload. Use a test destination to check authorized create and update paths independently. |

## ML Intern and externally managed sessions

The [ML Intern preset][u78] is selected at upstream build time.
The deployment also supplies eligible models and tools. The native client
treats ML Assistant conversations as read-only. The simulated assistant
question in the GTK fixture uses an ordinary writable conversation.
Review tasks, payments, budget changes and publishing approvals remain
outside the native request panel.

| Area and upstream evidence | Native gap and service boundary | Acceptance check |
| --- | --- | --- |
| Plan and budget · [strip][u79], [plan][u80], [waiting][u62] | Open. Model restrictions, progress, editable compute budget and timed waits require a real run state. | Compare the active step and remaining budget with the server. Cancel an edit, reopen a waiting turn and choose Check now exactly once. |
| Queued instructions · [queue][u81], [interrupt][u82], [side question][u83], [commands][u84] | Open. Queue, edit, remove or send now during a run. The `/btw` command asks a separate question. | Queue two prompts, edit one, remove the other and verify one delivery. Ask a side question without replacing the primary run. |
| Hub mentions · [autocomplete][u61], [keyboard][u40] | Open. Suggestions group models, datasets and Spaces where enabled. | Move with arrows, accept with Tab, dismiss with Escape and remove a mention without damaging adjacent text. |
| Registry and training · [registry][u85], [files][u86], [dashboard][u87] | Open. Inspect runs, calls, files, services and Trackio dashboards. Stopping a sandbox is a server action. | Reopen a run, inspect a file revision, attach the current dashboard view and check a rejected stop leaves the service visible. |
| Papers and previews · [reader][u88], [Space][u89], [workflow][u90] | Open. PDF navigation, quotes, Space console and workflow views require authorized files or external services. | Zoom a paper, quote a passage into the chat and follow it back. Reload a preview and decline a workflow permission request. |
| Review · [workspace][u91], [review data][u92], [submission][u93] | Open. Depending on schema, support focus, grid, table or list views, decisions, media controls and submission. | Open help with `?`, answer by number outside text fields, save progress, reload and submit a disposable review once. |
| Automations · [settings][u94], [managed chats][u28] | Open. Configure a watched repository, inspect deliveries and stop eligible automation runs. | Disable a test automation, verify the persisted state and open an earlier delivery in the managed conversation view. |
| Slack · [connect][u95], [installation][u96], [viewer][u97] | Open. Account linking, optional tool sync and a separate authorized read-only viewer are deployment integrations. | Decline linking, inspect a permitted read-only thread, follow its Slack link and ensure an unauthorized viewer cannot see session content. |

## Wire formats to preserve

* [API client][u98] uses the deployment's base path and
  `/api/v2`. Decode SuperJSON metadata, including ObjectId values, and handle
  empty successes and non-success responses separately.
* [Creating a thread][u38] posts JSON to
  `/conversation`. The response contains `conversationId` and a nested
  SuperJSON string named `conversation`. Preserve server IDs across reloads.
* [Sending a turn][u41] posts multipart data to
  `/conversation/{id}` with a JSON `data` field containing `inputs`, optional
  parent or retry `id`, `is_retry` and optional `generationId`. File parts
  use the `files` field. The [server][u42] validates UUIDs
  and rejects decoded uploads over 10 MiB. Fixture IDs cannot be used on the wire.
* [Saved attachments][u58] use `GET /conversation/{id}/output/{sha256}`
  on the connected deployment. A bearer session cannot use this route.
  Preview checks the returned MIME type against the message. Identical
  text can be stored under its first MIME type. The viewer permits a
  mismatch only within `text/plain`, `text/markdown`, `text/csv`, `text/xml`,
  `application/json`, `application/csv` and `application/xml`, with UTF-8
  validation and a matching hash. The [uploader][u99] hashes the
  decoded `File.text()` value even for binary data. Matching that identifier
  cannot establish that every image byte is unchanged.
* Initial responses use `application/jsonl`. [Reattachment][u45]
  uses `text/event-stream`, a message or generation identifier and a sequence
  cursor. Keep it separate from the cross-conversation activity feed.
* [Answering an input request][u71] posts JSON to
  `/conversation/{id}/elicitation` with `elicitationId`, `action` and,
  for an accepted form, `content`. Assistant answers also carry the
  current tool selection. A structured HTTP 409 with `answered` preserves
  the earlier decision. Follow the [server's continuation flag][u101].
  With `resume: false`, follow the original turn. With `resume: true`,
  submit one multipart request for the paused MCP call, with the existing
  message ID, `resumeElicitationId` and a new `generationId`. Omit new
  input and files. An empty continuation stream requires a fresh read.
* Model inference, routing, persistent storage, tool execution, permission
  checks and external deployments remain server responsibilities. Native
  acceptance needs evidence that the client displays their actual outcomes.

[u1]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%5Bid%5D/%2Bpage.svelte
[u2]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/tree/buildSubtree.ts
[u3]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/%2Blayout.ts
[u4]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/feature-flags/%2Bserver.ts
[u5]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/WelcomeModal.svelte
[u6]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/auth.ts
[u7]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/login/callback/%2Bserver.ts
[u8]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/logout/%2Bserver.ts
[u9]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/NavMenu.svelte
[u10]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/conversations/%2Bserver.ts
[u11]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/NavConversationItem.svelte
[u12]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/conversations/%5Bid%5D/%2Bserver.ts
[u13]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/settings/%28nav%29/application/%2Bpage.svelte
[u14]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/Alternatives.svelte
[u15]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/tree/addSibling.ts
[u16]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/stores/composerDrafts.ts
[u17]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/%2Bpage.svelte
[u18]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/linkParams.ts
[u19]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/LinkPromptModal.svelte
[u20]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/ShareConversationModal.svelte
[u21]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%5Bid%5D/share/%2Bserver.ts
[u22]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/r/%5Bid%5D/%2Bpage.ts
[u23]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/conversations/%5Bid%5D/export/%2Bserver.ts
[u24]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/export/%2Bserver.ts
[u25]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/models/%2Bpage.svelte
[u26]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/models/%5B...model%5D/%2Bpage.ts
[u27]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/models/%2Bserver.ts
[u28]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ChatWindow.svelte
[u29]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ModelSwitch.svelte
[u30]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/settings/%28nav%29/%5B...model%5D/%2Bpage.svelte
[u31]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ThinkingEffortChip.svelte
[u32]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ChatMessage.svelte
[u33]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/README.md
[u34]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/user/settings/%2Bserver.ts
[u35]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/privacy/%2Bpage.svelte
[u36]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/user/billing-orgs/%2Bserver.ts
[u37]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/OutOfCreditsNotice.svelte
[u38]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%2Bserver.ts
[u39]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/%2Blayout.svelte
[u40]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ChatInput.svelte
[u41]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/messageUpdates.ts
[u42]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/generation/conversationRequest.ts
[u43]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/types/MessageUpdate.ts
[u44]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/generation/stopConversation.ts
[u45]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%5Bid%5D/stream/%2Bserver.ts
[u46]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/streamReconnect.ts
[u47]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/GenerationLiveWatcher.svelte
[u48]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/generations/live/%2Bserver.ts
[u49]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/constants/mime.ts
[u50]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/UrlFetchModal.svelte
[u51]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/VoiceRecorder.svelte
[u52]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/transcribe/%2Bserver.ts
[u53]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/MarkdownRenderer.svelte
[u54]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/marked.ts
[u55]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/markedLight.ts
[u56]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/CodeBlock.svelte
[u57]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ImageLightbox.svelte
[u58]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%5Bid%5D/output/%5Bsha256%5D/%2Bserver.ts
[u59]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/Modal.svelte
[u60]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/MobileNav.svelte
[u61]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/HfHubMentionAutocomplete.svelte
[u62]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/TurnWaitBanner.svelte
[u63]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/mcp/MCPServerManager.svelte
[u64]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/mcp/ServerCard.svelte
[u65]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/mcp/servers/%2Bserver.ts
[u66]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/mcp/selection/%2Bserver.ts
[u67]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ToolCallsSummary.svelte
[u68]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ToolUpdate.svelte
[u69]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ElicitationForm.svelte
[u70]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/AskQuestion.svelte
[u71]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%5Bid%5D/elicitation/%2Bserver.ts
[u72]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/artifacts.ts
[u73]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ArtifactPanel.svelte
[u74]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/ExternalLinkModal.svelte
[u75]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/ScreenshotAnnotationModal.svelte
[u76]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/DeployToSpaceModal.svelte
[u77]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/spaces/deploy/%2Bserver.ts
[u78]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/mlAssistantFlag.ts
[u79]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/MlAssistantStrip.svelte
[u80]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/PlanCard.svelte
[u81]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/QueuedInputs.svelte
[u82]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/conversation/%5Bid%5D/queue/interrupt/%2Bserver.ts
[u83]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/SideQuestionPanel.svelte
[u84]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/slashCommands.ts
[u85]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/MlRegistryPane.svelte
[u86]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/MlFileVersionView.svelte
[u87]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/TrackioPane.svelte
[u88]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/PaperPane.svelte
[u89]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/SpacePane.svelte
[u90]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/WorkflowPane.svelte
[u91]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/components/chat/MlReviewPane.svelte
[u92]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/conversations/%5Bid%5D/reviews/%5BreviewId%5D/%2Bserver.ts
[u93]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/api/v2/conversations/%5Bid%5D/reviews/%5BreviewId%5D/submit/%2Bserver.ts
[u94]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/settings/%28nav%29/automations/%2Bpage.svelte
[u95]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/slack/connect/%2Bpage.svelte
[u96]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/slack/installed/%2Bpage.svelte
[u97]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/routes/slack/view/%5Bid%5D/%2Bserver.ts
[u98]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/APIClient.ts
[u99]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/files/uploadFile.ts
[u100]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/mcp/elicitationSchema.ts
[u101]: https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/utils/sendElicitationAnswer.ts
