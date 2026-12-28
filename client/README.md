# Hugging Face Chat UI on Nona

Start `./native`, enter the base URL of a compatible Chat UI deployment and
choose **Connect**. You can also pass `--server https://your-chat-ui.example.org`.
Include any base path. Use HTTPS for remote servers. HTTP is limited to loopback.
The address is a Chat UI application URL, separate from its model provider URL.

1. Use **Older chat** and **Newer chat** to navigate history. **Refresh** reads
   the open conversation again. **Connect** reloads the list.
2. Use **Prior turn** or **Later turn** to choose a message. The upstream
   branch picker switches between siblings. Long transcripts have text pages.
3. **Next model** selects the model for **New chat**. Type below the branch
   picker and use **Send message**. New input goes to the end of the open branch.
4. **Cancel** interrupts a request. During generation the client also asks
   the server to stop. Acknowledgement can precede final persistence. Refresh
   to see the saved result. Closing the window only disconnects the client.
5. Enter part of a title above the transcript and select **Find title**.
   Search checks the pages of conversation titles on this device.
   **All chats** resets the filter. Enter a new title and choose **Rename**
   to save a name of up to 100 UTF-16 units on the server.
6. Select a user turn and choose **Edit turn**. **Send as branch** submits
   the edited text against the selected message ID. **Cancel edit** restores
   the previous draft. For an assistant turn choose **Retry reply**.
   The earlier answers remain accessible through the branch picker.
7. Choose **Attach file** to open the GTK chooser. The files to send appear
   above the transcript. **Remove last** removes the most recent selection.
   Switching conversations stores the draft and file contents in memory.

### Share a conversation

**Anyone with a public link can read and import the whole snapshot.** It
includes other branches, the system prompt, attachments, tool activity
and additional information saved on messages. The selected branch only
controls which one opens first. Check the contents of every branch and
file before sharing. No unsent draft is included.

1. With a finished chat open, select the branch you want readers to see
   first. Choose **Share**, then **Share chat**. **Keep private** cancels
   before publication. **Create link** asks this deployment to publish
   the snapshot. Select the resulting text and use Ctrl+A and Ctrl+C.
2. In **Share**, paste a link from that same deployment or enter its
   seven-character ID. Choose **Preview link**. Use **Prior turn** and
   **Later turn** to select a branch point and **Previous** or **Next**
   to switch branches. Opening the preview leaves your chat and draft
   in place. Use **Back to chat** to return.
3. **Import chat** requests a copy in your own history. A previous import
   can open the existing conversation, including your later changes. If
   the server refuses, the preview stays readable. Token sessions can
   preview but cannot publish or import.

The client checks the saved chat again before requesting publication.
The server has no atomic check for concurrent changes. It can reuse an
older link when the message IDs, authors and contents match, even if
other details changed. Legacy chats with regenerated IDs can fail the
comparison. An interrupted request can leave a public snapshot behind.
The client never retries publication automatically. Closing the window
does not revoke a link.

### Resume a reply

Open a conversation while its assistant is still working. **Following
reply** means the client is watching that turn on the server. This also
works after restarting with the same session. You can enter a draft or
switch chats. Leaving a conversation closes its reader. Returning starts
with the server's saved message and requests only later events.

* Use **Stop** to ask the server to interrupt a running turn you are
  following. Closing the window just disconnects the viewer. If the turn is
  waiting for input, you can [answer a request](#answer-a-request) here
  or follow the reply when another client answers.
* During a network interruption the client retries the subscription with
  increasing delays. **Refresh** reads a fresh snapshot after the retry
  limit or a server refusal. The final text comes from another server read.
* If the original submission breaks midstream, the client checks for the
  exact generation ID before adopting the reply. It never automatically
  repeats the submission. If recovery fails, check the conversation before
  sending again.

This requires the deployment's turn event stream and a writable session.
The account-wide activity feed and recovery of unsubmitted drafts across
a process restart remain open.

### Model directory

Choose **Models** and enter words from the model name or ID. Search ignores
case and splits on punctuation. **Previous page** and **Next page** move
between sets of four cards. **Current chat** marks the conversation's model.
**New chats** marks the selection in the composer, which may be temporary.
Choose **Details** to inspect the model ID, capabilities, provider list,
published links and selected generation parameters. The indicators account
for saved profile overrides. Actual availability depends on the deployment.

* **Choose model** updates the profile default through the server's
  subscription route and verifies the saved setting. The current conversation
  keeps its model. Use **Reload models** if the save was interrupted.
* **Start chat** creates a conversation with this model and its applicable
  system prompt. The profile default stays unchanged.
* **Replace model** applies only to an editable conversation whose former
  model is missing from the catalog and returns HTTP 404. Finish any pending
  turn first. Check the conversation ID and both model IDs. **Keep model**
  cancels without a write. **Confirm change** rechecks the server, updates
  that chat and reads it back. Older replies show **Produced by** when
  the server supplies the model. The draft and attachments remain local.
  After a connection error, return to the chat and choose **Refresh**.

Token sessions are read-only. The client uses the Chat UI deployment for
all model requests. It does not install models or contact providers directly.

### Conversation history

Choose **History** to retrieve the conversation index from the current
server. It loads pages in server order with a 32 MiB total response limit,
keeping the first occurrence of each ID. **Search history** filters titles
on the device. **Previous page** and **Next page** show six rows at a time.
Use **Refresh history** to pick up changes made on another device.

Enter a phrase and choose **Search messages** to scan the user and assistant
text on every branch. Matching ignores case and treats punctuation literally.
Each matching message appears once with an excerpt. **Open** reads the
conversation again, checks the message ID and phrase, and opens that branch
near the match. **Earlier text** and **Later text** navigate the surrounding
transcript. Choose **Show titles** or edit the search field to return to the
title filter. Deletion is disabled in message results.

The phrase stays on the device. The client requests one conversation at a
time from the connected server, so large histories can take time. Each read
has a two-minute timeout. The result list uses an 8 MiB budget for IDs,
excerpts and row overhead. Cancel or retry an interrupted search from
History. Only a finished search displays results. System prompts, filenames,
reasoning and tool updates are excluded from the text scan.

**Open** loads the selected thread. Rolling date groups, UTC timestamps
and conversation IDs help distinguish identical titles. The composer draft,
attachments and branch selection follow the conversation ID while the
session is open. A successful switch to a different server clears them.

**Delete** opens a [confirmation](../docs/history-confirm.png) with the
server address and conversation ID. **Keep chat** cancels without sending
a request. **Delete chat** removes that conversation. **Delete all** has
a separate confirmation and applies to the entire connected account or
guest session, including managed conversations, other pages and titles
outside the search. Choose **Keep all** to cancel. Deletions are permanent.
Bearer sessions cannot delete.

If a deletion times out or the server reports an error, the server may
already have removed the data. The client never retries automatically.
Refresh the history before trying again. Returning immediately to chat
clears the old view until the server index is read again.

### Files and exports

Choose **Files** after connecting. Use **Previous file** and **Next file** to
select an export or attachment. Draft files come first, followed by the
conversation trace when available, files on the active branch and the
account archive. You can [preview an attachment](#preview-an-attachment)
without choosing a destination. To save a copy, enter an absolute destination
directory or use **Choose folder**. Check the suggested name, then select **Save file**.
Use **Cancel** to stop a download and **Back to chat** to return. Select
another branch in the transcript to see its attachments.

| Choice | Data and permissions |
| --- | --- |
| Conversation JSON | The server's original version 1 `chat-ui-conversation-trace` for an owned conversation, including branches, tool results and attachment metadata. Up to 16 MiB. |
| Attachment | A draft snapshot, saved inline bytes or a file referenced by hash. The latter needs a Chat UI session and uses the deployment's output route. Up to 16 MiB per download. Inline data must also fit in the 32 MiB conversation response. |
| Account ZIP | The server checks for a signed-in administrator and `ENABLE_DATA_EXPORT=true`. It allows one export per hour. The client limits the archive to 64 MiB and never retries automatically. |

Use a private folder on a trusted device. Exports can contain sensitive text
and tool data. The client creates a new file with mode `0600` on Linux.
It refuses existing names and checks that the destination still refers to
the selected directory before saving. The file stays on disk across restarts.
The client does not publish a share link or extract the archive.

Account exports can omit attachments unavailable on the server. The client
checks ZIP directory records and the presence of `conversations.json` and
`assistants.json`. ZIP64 is unsupported. The client does not decompress
entries or verify CRCs. The [GTK test](../ci/downloads.sh) separately opens
the saved test ZIP and checks its entries, contents and CRCs after restart.

### Preview an attachment

In **Files**, select an attachment and choose **Preview file**. **Local
snapshot** opens the bytes chosen when you attached the file, even if you
have since edited or deleted the original. Previewing that snapshot does
not upload it. **Remove draft file** removes the selected attachment from
the composer and leaves saved messages unchanged.

* **Text** opens in a read-only view. Use **Previous page** and **Next page**
  for long files. Text must be nonempty UTF-8 without NUL characters, up
  to 1 MiB. The viewer accepts `text/*`, JSON, XML and CSV. Markup and
  code appear as plain text.
* **Images** open fitted to the window. **Zoom in** and **Zoom out** range
  from 1× to 5×. Use **Left**, **Right**, **Up** and **Down** to pan, then
  **Fit image** to reset. The viewer applies embedded EXIF orientation.
  Static PNG and JPEG files can be up to 8 MiB, 4,096 pixels on either
  side and 8,388,608 pixels in total. The [upload limit](#attachments)
  for newly selected files is still 1 MiB.

Use **Cancel preview** to stop loading. Press **Escape** or choose **Close
preview** to return to the file list. Only **Save file** creates a lasting
copy. Keep the packaged `chat-image` executable beside `native` for image
previews. It receives image bytes through a pipe. Zooming and panning reuse
the same bytes without fetching the file again.

Saved inline data opens locally. A saved hash or **Reused attachment**
requires a Chat UI session on the connected server. Bearer sessions cannot
read that route. The viewer checks the response type and size. It permits
a different text type only among plain text, JSON, XML, CSV and Markdown,
and still checks UTF-8 and the saved hash. It never loads external URLs.

The [pinned uploader](https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/files/uploadFile.ts)
computes SHA-256 over the result of `File.text()`, even for images. The
viewer checks that same identifier. Different binary files can decode
to the same text, so a matching identifier cannot prove byte-for-byte
integrity. The client also checks the image format and dimensions.

### Profile settings

Connect to your deployment and open **Settings** in the bottom row. The
panel shows the current account or guest session. **Next model** here chooses
the default model to save. The button in the main composer changes only the
next conversation. Enter a custom system prompt and select **Use prompt**.
**Disable prompt** retains the text and explicitly sends an empty instruction.
**Reset prompt** removes both overrides so the server supplies its default.
Existing conversations keep their own instructions.

Choose **Save settings** to merge the edited keys into a fresh server
snapshot. The client reads it back before confirming. On a conflict, use
**Reload settings** to discard the pending edits and load the server version.
Chat UI has no conditional settings write. Changes by another device in
the interval between the last read and write can still be lost. If a save
is interrupted, reload to check the result. A first guest write interrupted
before the cookie arrives can leave an inaccessible server profile.

Smooth mode groups incoming tokens into short frames. Raw mode displays
each update immediately. Model overrides affect image acceptance and tool
availability. The deployment applies supported reasoning and provider
preferences. On HuggingChat, use **Next provider** to cycle among routing
policies, available providers and the server default. Model capability
switches managed by the deployment stay disabled. The sharing preference
is part of the server profile. Haptics, direct paste, example visibility
and artifact overrides can be saved but have no local effect yet.

Settings require a compatible server and a writable session. A read-only
token cannot update them. The client keeps the cookie in memory. To use
the same guest profile after a restart, supply the original cookie as
described under [Sessions and limits](#sessions-and-limits).

### Attachments

Select up to five regular files of up to 1 MiB each. UTF-8 text files may
use `.txt`, `.md`, `.json`, `.csv`, `.xml`, `.log`, `.py`, `.js` or `.ts`.
PNG and JPEG files require a model that advertises support. Use a simple
filename without quotes, semicolons or path separators. The picker takes a
snapshot. Later edits to the local file leave that snapshot unchanged.

**Send message** uploads the selected contents and filenames to the connected
server. A user edit keeps supported server files through their saved hashes.
Use **Remove last** or **Attach file** to change the set for the new branch.
An assistant retry uses the original question and leaves unsent files alone.
Editing is disabled when the saved attachment references are incompatible.

### Tools

In a writable conversation choose **Load tools**. The client reads model
support and account preferences, then lists eligible servers configured by
the Chat UI deployment. **Next server** shows the next choice. Review the
displayed server before choosing **Enable tool**. The deployment can now
send information from the chat to that service. **Disable tool** removes
the server for subsequent turns. Changing chats, reconnecting, reloading
the list or closing the client resets the selection.

The client sends base server names. The deployment keeps its configured
headers and controls actual tool execution. The client does not connect
to the displayed MCP URL. OAuth, manual server registration and browser
local storage import remain open. Read-only sessions cannot enable tools.

The transcript shows tool call progress, completion and failure. Choose
**Tool details** to reveal short text results and errors, then **Hide details**
to collapse them. The view retains up to 24 calls per reply. It omits raw
arguments and restricts previews to two visible text outputs per call.
Treat these previews as sensitive. Filtering common credential patterns
cannot guarantee that arbitrary tool output is safe to share.

### Answer a request

In a writable chat, **Input requested** identifies a tool or assistant
waiting for a response on the current branch. Choose **Next request** if
several are pending, then **View request**. Check who is asking and why.
The requesting service can receive your answer. Never enter credentials.

1. Use **Prior field** and **Next field** to inspect the whole form.
   **Reset field** restores its original value. For a choice, use
   **Next option** and **Select option**. You can select several items
   when allowed. If offered, select **Other** and type your own answer.
2. Choose **Review answer** to check required fields, formats and limits.
   Read the values, including defaults, then use **Go back** to edit or
   **Submit answer** to send. For a link, check the destination and any
   warnings. The client never opens the URL. Use **Mark complete** and
   confirm only if you already completed the requested action elsewhere.
3. **Decline** and **Dismiss** each ask for confirmation and send a
   decision without your form values. **Back to chat** closes the panel
   without responding and discards edits to the form. Your message draft
   stays in the composer.

Fields can ask for text, an email address, a URI, a number, a yes/no
response or a choice. Enter dates as `2027-03-15` and local dates with
times as `2027-03-15T10:30`. Check the UTC time in the review. Tool forms
can have up to 32 fields and 100 options per choice. Text and selected
values together can use up to 10,000 UTF-16 units. **Other** allows up to
200. Individual fields can have tighter limits.

A request may expire or be answered elsewhere. An earlier answer stands
if the server reports a conflict. The client continues the same turn
only when the server requests it. If delivery is uncertain, **Refresh**
the conversation before trying again. If a continuation fails after
the server saved your answer, refresh and check whether the question is
still open. Confirm it again only to continue with the saved answer.

Real ML Assistant chats, managed conversations and bearer sessions remain
read-only. The [local GTK scenario](../ci/questions.sh) simulates an
assistant question in an ordinary writable chat. Review tasks, payments,
budget changes and publishing approvals are unsupported.

### Account

Choose **Account** to see the server address, deployment name, profile
and permissions. **Reload account** checks the current identity. **Connect**
also checks the session before restoring a draft. Guests on deployments
that require login can browse accessible data. Public guest deployments
can also allow new chats. A changed identity clears local session data.

![Account panel with a disposable profile and a masked token](../docs/account.png)

**Sign in** checks an access token and opens the first available conversation.
The existing chat and draft stay in place if this fails. A successful switch
clears the previous drafts and selected attachments. Verify the server address
before entering a token. The [pinned server](https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/src/lib/server/auth.ts#L510-L555)
expects an existing Chat UI profile and a Hugging Face token with write
permission. **Only use a trusted deployment. It receives the full token.**
The desktop client restricts bearer requests to reads under `/api/`.
Sending a message requires a writable Chat UI session. The browser login
address is informational. Browser OIDC sign-in uses a separate session.

**Disconnect** clears this client's session locally, including drafts and
selected attachments. **Sign out** also asks the server to end the Chat UI
session after checking the profile again. Neither action revokes a token or
signs out of an external identity provider. If the result is uncertain,
the client drops its local session and leaves server verification to you.
It never repeats the sign-out request automatically. The account panel is
disabled in trace mode.

### Sessions and limits

Guest access depends on the deployment. For an existing session, supply
`NONA_CHAT_COOKIE` as a Cookie header value for the server specified with
`--server`. Alternatively, `NONA_CHAT_TOKEN` allows read-only access to the
conversation API. Use just one variable. The client locks the supplied
address for authenticated sessions. The client does not follow redirects.
It stores session cookies, draft text and branch selections in memory.
After restarting, supply the same account session to retrieve its conversations.
The synthetic test server keeps the same guest history for both launches.

The [API layer](api.js) uses the pinned deployment's SuperJSON and JSONL
formats. Metadata and requests have an 8 MiB limit. Complete conversation
reads and streams have a 32 MiB limit. Operations time out after two minutes,
with a fresh timeout per chat during search. Integrated OIDC login, rich content,
interactive artifact previews and custom tool servers are still open.
Use `--trace` only with synthetic data. It logs visible text and ignores
credentials. The local test endpoint is reserved for the CI fixture.

## Offline branch editor

Both modes use the [Chat UI source at d5bc26d](https://github.com/huggingface/chat-ui/tree/d5bc26d235f2f4c887d401201557d997830e82cf).
Run `./native --demo` for the offline example.
Two sample conversations each contain a follow-up question with several possible
answers. You can switch answers, compose an alternative, change conversations
and return to the selected answer and draft.

## Build inputs

Run these commands from the repository root.

```sh
npm ci
npm run prepare:client
npm test
```

These commands build the JavaScript entries and run the headless checks,
including [form validation](elicitation.test.mjs), [answer and continuation
requests](answers.test.mjs) and [attachment previews](preview.test.mjs). For the native
application, follow the [Linux build instructions](../README.md#build-from-source).
The client needs Nona's `--module` flag and `bash ci/image.sh` builds
the companion `out/chat-image` executable.

`fetch.mjs` verifies each file against a pinned SHA-256 digest and stores
the original bytes under `client/upstream/`. Repeating the preparation step
with an intact cache requires no network. The download includes Chat UI's
[Apache 2.0 license](https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/LICENSE).
Include that license with any distributed bundle containing the upstream code.

| Upstream file under `src/lib/` | Responsibility |
| --- | --- |
| `components/chat/Alternatives.svelte` | Computes the selected index and renders the counter and previous/next controls. |
| `utils/tree/buildSubtree.ts` | Resolves the ancestor chain for the active reply. |
| `utils/generationState.ts` and `types/MessageUpdate.ts` | Detect active assistant generations and wait for a cancelled turn to settle. |
| `utils/streamReconnect.ts` | Calculates the delay before a new subscription attempt. |
| `utils/mergeFinalAnswer.ts` | Reconciles the streamed text with final answers, including tool calls and interruptions. |
| `types/McpElicitation.ts` and `server/mcp/elicitationSchema.ts` | Limit alternative answers and validate response values against the fields requested by the server. |
| `utils/elicitationDate.ts` | Formats date and time defaults for editing. |
| `utils/tree/addSibling.ts` | Appends an alternative and updates the parent message's children. |
| `stores/composerDrafts.ts` | Saves a draft on leaving a conversation and retrieves it on return. |
| `constants/mime.ts` | Defines allowed text and image media types. |

`App.svelte` supplies the sample messages and native layout. The build maps
the two Carbon chevrons to local text components. The offline adapter
`session-id.js` supplies unique keys within the running process in place
of the upstream UUID dependency. Those keys are unsuitable for sharing
or persisting conversations.

## Try the offline editor

1. In **Lisbon trip**, choose **Next** to see the tile museum suggestion.
2. Enter `Walk to the market.` and switch to **Team lunch**. The second
   conversation has its own empty draft.
3. Return to **Lisbon trip**. The selection and draft should both be restored.
4. Choose **Save as branch**. The new reply becomes alternative 4 of 4.
   Choose **Previous** to see the picnic suggestion and **Next** to return.
5. **Copy reply** places the selected text in the editor. **Clear draft**
   discards only the draft.

The editor accepts a single line of up to 72 UTF-16 code units. It stores
everything in memory. There is no model connection, sign-in, server sync,
file upload or full SvelteKit page in this example.
