<script>
  import Alternatives from './upstream/src/lib/components/chat/Alternatives.svelte'
  import { saveComposerDraft, takeComposerDraft } from './upstream/src/lib/stores/composerDrafts.ts'
  import { createClient, messagePath } from './api.js'
  import { caption, chunk, chunkSize } from './display.js'

  let { endpoint = '', credentials = {}, testSession = false } = $props()
  let server = $state(endpoint)
  let connected = $state(false)
  let busy = $state(false)
  let status = $state('Enter a Chat UI server address and connect.')
  let history = $state.raw([])
  let models = $state.raw([])
  let model = $state(0)
  let page = $state(0)
  let more = $state(false)
  let position = $state(-1)
  let conversation = $state.raw(null)
  let path = $state.raw([])
  let cursor = $state(0)
  let draft = $state('')
  let generating = $state('')
  let offset = $state(0)
  let locked = $derived(!!(credentials.token || credentials.cookie || testSession))
  let readOnly = $derived(!!credentials.token || !!conversation?.shared ||
    !!conversation?.slackThreadUrl || !!conversation?.automationRepoUrl || !!conversation?.mlAssistant)
  let message = $derived(path[cursor] ?? { id: '' })
  let siblings = $derived(path[cursor - 1]?.children ?? [message.id])
  let text = $derived(transcript(path, generating))
  let last = $derived(Math.max(0, Math.ceil(text.length / chunkSize) - 1))
  let part = $derived(Math.max(0, last - offset))
  let displayed = $derived(chunk(text, part))
  const selections = new Map()
  let session = null
  let request = null
  let scope = ''
  let generation = null

  function transcript(messages, stream) {
    const body = messages.filter(m => m.from !== 'system').map(m => {
      const who = m.from === 'user' ? 'You' : m.from === 'assistant' ? 'Assistant' : m.from
      return who + '\n' + String(m.content ?? '')
    }).join('\n\n')
    return body + stream
  }

  function stop(reason) {
    const previous = request
    if (!previous) return
    request = null
    generation = null
    clearTimeout(previous.timeout)
    previous.controller.abort()
    busy = false
    status = reason
  }
  $effect(() => () => stop('Closed'))

  function cancel() {
    const point = generation
    stop('Cancelled. Refresh to check server state.')
    if (!point) return
    run('Stopping generation…', async (signal, active) => {
      await session.stop(point.id, {
        generationId: point.generationId, seenContentLength: point.seenContentLength
      }, signal)
      if (!active()) return
      const updated = await session.get(point.id, signal)
      if (!active()) return
      show(updated, position)
      status = 'Stop acknowledged. Refresh to check the saved reply.'
    })
  }

  async function run(label, action) {
    if (request) return
    const controller = new AbortController()
    const task = { controller, timeout: setTimeout(() => stop('Timed out. Refresh to retry.'), 120000) }
    request = task
    busy = true
    status = label
    const active = () => request === task
    try {
      await action(controller.signal, active)
    } catch (error) {
      if (!active()) return
      status = error.status ? 'Chat UI HTTP ' + error.status + (error.status === 401 ? ' · Check your session.' : '')
        : 'Request failed. Check the server address, connection and Chat UI version.'
    } finally {
      clearTimeout(task.timeout)
      if (active()) {
        generation = null
        request = null
        busy = false
      }
    }
  }

  function changeServer(value) {
    if (locked || busy) return
    if (connected) {
      remember()
      connected = false
      history = []
      models = []
      more = false
      page = 0
      position = -1
      session = null
      install(null)
    }
    server = value
    status = 'Connect to this server to load its conversations.'
  }

  function remember() {
    if (!conversation) return
    const key = scope + '/' + conversation.id
    saveComposerDraft(key, { draft, files: [], paperQuotes: [], dashboardViews: [] })
    selections.set(key, { selected: path[cursor]?.id, leaf: path.at(-1)?.id })
  }
  function install(next, selected, leaf) {
    const chain = next ? messagePath(next, leaf) : []
    let index = chain.findIndex(m => m.id === selected)
    if (index < 0) {
      index = Math.max(0, chain.length - 1)
      for (let i = 0; i + 1 < chain.length; i++) {
        if (chain[i].children?.length > 1) index = i + 1
      }
    }
    conversation = next
    path = chain
    cursor = index
    offset = 0
    generating = ''
    draft = next ? takeComposerDraft(scope + '/' + next.id).draft : ''
  }
  function show(next, index) {
    remember()
    const selection = next && selections.get(scope + '/' + next.id)
    const leaf = next?.messages.find(m => m.id === selection?.leaf)
    install(next, selection?.selected, leaf?.id)
    position = index
    status = next ? 'Conversation loaded' : 'No conversations yet.'
  }

  function connect() {
    const url = server.trim()
    if (!url) return
    run('Loading conversations…', async (signal, active) => {
      const client = session && url === scope ? session : createClient(url, credentials)
      const listing = await client.list(0, signal)
      if (!active()) return
      const first = listing.conversations[0]
      const chat = first ? await client.get(first.id, signal) : null
      if (!active()) return
      let available = []
      if (!credentials.token) {
        try { available = await client.models(signal) }
        catch { /* Existing conversations still work without the model catalog. */ }
      }
      if (!active()) return
      remember()
      conversation = null
      scope = url
      session = client
      history = listing.conversations
      more = listing.hasMore
      page = 0
      model = 0
      models = available
      connected = true
      show(chat, first ? 0 : -1)
    })
  }

  function move(direction) {
    run('Loading conversation…', async (signal, active) => {
      let list = history
      let index = position + direction
      let target = page
      let hasMore = more
      if (index < 0 || index >= list.length) {
        target += direction
        const result = await session.list(target, signal)
        if (!active()) return
        list = result.conversations
        if (!list.length) {
          status = 'No additional conversations. Reconnect to refresh the list.'
          return
        }
        hasMore = result.hasMore
        index = direction < 0 ? list.length - 1 : 0
      }
      const chat = await session.get(list[index].id, signal)
      if (!active()) return
      show(chat, index)
      history = list
      page = target
      more = hasMore
    })
  }

  function branch(event) {
    if (busy || !conversation || !siblings.includes(event.id)) return
    try {
      const next = messagePath(conversation, event.id)
      const index = next.findIndex(m => m.id === event.id)
      if (index < 0) throw new Error('Missing message')
      path = next
      cursor = index
    } catch {
      status = 'Cannot open this branch. Refresh the conversation.'
      return
    }
    offset = 0
    generating = ''
  }

  function start() {
    run('Creating conversation…', async (signal, active) => {
      const created = await session.create(models[model].id, signal)
      if (!active()) return
      // A created chat belongs to the newest page. Refetch on subsequent paging.
      if (page !== 0) {
        const first = await session.list(0, signal)
        if (!active()) return
        history = first.conversations
        page = 0
        more = first.hasMore
      }
      history = [created, ...history.filter(item => item.id !== created.id)]
      show(created, 0)
      status = 'Conversation created'
    })
  }

  function send() {
    if (!draft.trim() || !conversation || readOnly || busy) return
    const inputs = draft
    const id = conversation.id
    const parent = path.at(-1)?.id
    run('Generating…', async (signal, active) => {
      let tokens = ''
      const prefix = '\n\nYou\n' + inputs + '\n\nAssistant\n'
      generating = prefix
      offset = 0
      const generationId = process.getBuiltinModule('node:crypto').randomUUID()
      generation = { id, generationId, seenContentLength: 0 }
      const result = await session.send(id, { inputs, id: parent, generationId }, update => {
        if (!active()) return
        if (update.type === 'stream') tokens += update.token
        if (update.type === 'finalAnswer') tokens = update.text
        generation.seenContentLength = tokens.length
        generating = prefix + tokens
      }, signal)
      if (!active()) return
      generation = null
      generating = prefix + result.text
      draft = ''
      // The server owns message IDs. Refresh before allowing another turn.
      const saved = await session.get(id, signal)
      if (!active()) return
      install(saved)
      status = result.interrupted ? 'Generation interrupted' : 'Reply received'
    })
  }
</script>

<div class="workspace">
  <section class="toolbar">
    <input aria-label="Chat UI server" value={server} disabled={locked || busy}
      oninput={e => changeServer(e.target.value)} />
    <button class="compact" onclick={connect} disabled={busy || !server.trim()}>Connect</button>
    <button class="compact" onclick={cancel} disabled={!busy}>Cancel</button>
  </section>
  <p class="hint">{status}</p>
  <section>
    <button class="compact" onclick={() => move(-1)} disabled={busy || (page === 0 && position <= 0)}>Newer chat</button>
    <button class="compact" onclick={() => move(1)} disabled={busy || (!more && position + 1 >= history.length)}>Older chat</button>
    <button class="compact" onclick={() => move(0)} disabled={busy || !conversation}>Refresh</button>
    <p>{connected ? 'Page ' + (page + 1) + '   ·   ' + (position + 1) + ' of ' + history.length : 'Disconnected'}</p>
  </section>
  <p class="heading">{caption(conversation?.title) || (conversation ? 'New conversation' : 'Chat UI')}</p>
  <p class="hint">{caption(conversation?.model) || 'Connect to a Chat UI deployment to load your conversations.'}</p>
  <textarea readonly aria-label="Conversation" value={displayed}></textarea>
  <section>
    <button class="compact" onclick={() => offset = offset + 1} disabled={part === 0}>Earlier text</button>
    <button class="compact" onclick={() => offset = offset - 1} disabled={part === last}>Later text</button>
    <button class="compact" onclick={() => cursor = cursor - 1} disabled={busy || cursor <= 0}>Prior turn</button>
    <button class="compact" onclick={() => cursor = cursor + 1} disabled={busy || cursor + 1 >= path.length}>Later turn</button>
    <p class="hint">{path.length ? 'Turn ' + (cursor + 1) + ' of ' + path.length + ' · ' + message.from : 'No turns'}</p>
  </section>
  <Alternatives {message} alternatives={siblings} loading={busy} onshowAlternateMsg={branch} />
  <textarea aria-label="Message" value={draft} disabled={busy || !conversation || readOnly}
    oninput={e => draft = e.target.value}></textarea>
  <section>
    <button onclick={send} disabled={busy || !conversation || readOnly || !!generating || !draft.trim()}>Send message</button>
    <button class="compact" onclick={() => model = (model + 1) % models.length} disabled={busy || models.length < 2}>Next model</button>
    <button class="compact" onclick={start} disabled={busy || !models.length}>New chat</button>
    <p class="hint">{credentials.token ? 'Read-only token session' : (caption(models[model]?.id) || 'No model selected')}</p>
  </section>
</div>
