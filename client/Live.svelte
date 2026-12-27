<script>
  import Alternatives from './upstream/src/lib/components/chat/Alternatives.svelte'
  import { saveComposerDraft, takeComposerDraft } from './upstream/src/lib/stores/composerDrafts.ts'
  import { createClient, messagePath } from './api.js'
  import { caption, chunk, chunkSize } from './display.js'
  import { isConversationGenerationActive } from './upstream/src/lib/utils/generationState.ts'
  import { fitsModel, maxFiles, reusable, snapshot } from './attachments.js'
  import { supportsTools } from './tools.js'
  import { formatTools } from './tool-display.js'

  let { endpoint = '', credentials = {}, testSession = false, chooseFile } = $props()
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
  let files = $state.raw([])
  let editFiles = $state.raw([])
  let attachments = $derived(editing ? editFiles : files)
  // The server places new uploads before stored references. Keep selection
  // order separately so Remove last still undoes the user's last addition.
  let uploadOrder = $derived([...attachments.filter(f => f.type === 'base64'),
    ...attachments.filter(f => f.type === 'hash')])
  let choosing = $state(false)
  let tools = $state.raw([])
  let toolIndex = $state(0)
  let tool = $derived(tools[toolIndex])
  let selectedTools = $state.raw([])
  let toolDetails = $state(false)
  let liveTools = $state.raw([])
  let title = $state('')
  let filter = $state('')
  let edit = $state(null)
  let truncateAt = $state(-1)
  let editing = $derived(edit !== null)
  let navigating = $derived(busy || editing)
  let generating = $state('')
  let stale = $state(false)
  let waiting = $derived(stale || running(conversation))
  let offset = $state(0)
  let locked = $derived(!!(credentials.token || credentials.cookie || testSession))
  let readOnly = $derived(!!credentials.token || !!conversation?.shared || !!conversation?.managedBy ||
    !!conversation?.slackThreadUrl || !!conversation?.automationRepoUrl || !!conversation?.mlAssistant)
  let message = $derived(path[cursor] ?? { id: '' })
  let siblings = $derived(path[cursor - 1]?.children ?? [message.id])
  let savedText = $derived(transcript(truncateAt < 0 ? path : path.slice(0, truncateAt), toolDetails))
  let streamTools = $derived(formatTools(liveTools, toolDetails))
  let text = $derived(savedText + generating + (streamTools ? '\n' + streamTools : ''))
  let canBranch = $derived(message.from === 'assistant' || (message.from === 'user' &&
    reusable(message.files) && message.content.length <= 65535 && !message.content.includes('\0') &&
    message.content.isWellFormed()))
  let last = $derived(Math.max(0, Math.ceil(text.length / chunkSize) - 1))
  let part = $derived(Math.max(0, last - offset))
  let displayed = $derived(chunk(text, part))
  const selections = new Map()
  let session = null
  let request = null
  let scope = ''
  let draftScope = ''
  let generation = null

  function running(chat) {
    if (!chat) return false
    if (chat.turnState?.status) return chat.turnState.status === 'running'
    return isConversationGenerationActive(chat.messages)
  }

  function restoreTranscript() {
    if (!generating) return
    generating = ''
    liveTools = []
    truncateAt = -1
    stale = true
  }

  function transcript(messages, detailed) {
    const body = messages.filter(m => m.from !== 'system').map(m => {
      const who = m.from === 'user' ? 'You' : m.from === 'assistant' ? 'Assistant' : m.from
      const list = Array.isArray(m.files) ? m.files.slice(0, 100) : []
      const calls = m.from === 'assistant' ? formatTools(m.updates, detailed) : ''
      return who + '\n' + String(m.content ?? '') +
        list.map(f => '\nAttachment · ' + (caption(f?.name) || 'File')).join('') +
        (calls ? '\n' + calls : '')
    }).join('\n\n')
    return body
  }

  function stop(reason) {
    const previous = request
    if (!previous) return
    request = null
    generation = null
    restoreTranscript()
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
      let updated = await session.get(point.id, signal)
      for (let attempt = 0; active() && running(updated) && attempt < 8; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 400))
        if (!active()) return
        updated = await session.get(point.id, signal)
      }
      if (!active()) return
      show(updated, position)
      const reply = updated.messages.find(m => m.generationId === point.generationId && m.from === 'assistant')
      if (reply) {
        path = messagePath(updated, reply.id)
        cursor = path.findIndex(m => m.id === reply.id)
      }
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
      restoreTranscript()
      status = error.status ? 'Chat UI HTTP ' + error.status + (error.status === 401 ? ' · Check your session.' : '')
        : 'Request failed. Check the server address, connection and Chat UI version.'
      if (stale) status += editing ? ' Cancel edit and refresh before retrying.' : ' Refresh before retrying.'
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
    if (locked || navigating) return
    if (connected) {
      remember()
      connected = false
      history = []
      models = []
      more = false
      page = 0
      title = ''
      filter = ''
      position = -1
      session = null
      install(null)
    }
    server = value
    status = 'Connect to this server to load its conversations.'
  }

  function remember() {
    if (!conversation) return
    const key = draftScope + '/' + conversation.id
    saveComposerDraft(key, { draft, files, paperQuotes: [], dashboardViews: [] })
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
    if (conversation?.id !== next?.id || conversation?.model !== next?.model) {
      resetTools()
      toolDetails = false
    }
    liveTools = []
    conversation = next
    stale = false
    path = chain
    cursor = index
    edit = null
    editFiles = []
    truncateAt = -1
    offset = 0
    generating = ''
    const restored = next ? takeComposerDraft(draftScope + '/' + next.id) : { draft: '', files: [] }
    draft = restored.draft
    files = restored.files
  }
  function show(next, index) {
    remember()
    const selection = next && selections.get(draftScope + '/' + next.id)
    const leaf = next?.messages.find(m => m.id === selection?.leaf)
    install(next, selection?.selected, leaf?.id)
    position = index
    status = running(next) ? 'Generation in progress. Refresh to check for the saved reply.'
      : next ? 'Conversation loaded' : 'No conversations yet.'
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
      if (client !== session) draftScope = process.getBuiltinModule('node:crypto').randomUUID()
      scope = url
      session = client
      history = listing.conversations
      more = listing.hasMore
      page = 0
      model = 0
      models = available
      filter = ''
      title = ''
      connected = true
      show(chat, first ? 0 : -1)
    })
  }

  function search(query) {
    run('Searching recent and older conversations…', async (signal, active) => {
      const result = await session.search(query, signal)
      if (!active()) return
      const first = result.conversations[0]
      const chat = first ? await session.get(first.id, signal) : null
      if (!active()) return
      show(chat, first ? 0 : -1)
      filter = query
      title = ''
      history = result.conversations
      more = result.hasMore
      page = 0
      if (query) status = history.length ? 'Matching conversations · ' + history.length : 'No matching conversations'
    })
  }

  function rename() {
    const id = conversation.id
    const value = title.trim()
    if (!value || value.length > 100) {
      status = 'A conversation title needs 1 to 100 characters.'
      return
    }
    run('Renaming…', async (signal, active) => {
      const saved = await session.rename(id, value, signal)
      if (!active()) return
      conversation = { ...conversation, title: saved }
      history = history.map(item => item.id === id ? { ...item, title: saved } : item)
      title = ''
      if (filter && !saved.toLowerCase().includes(filter.toLowerCase())) {
        const list = await session.list(0, signal)
        if (!active()) return
        filter = ''
        history = list.conversations
        page = 0
        more = list.hasMore
        position = history.findIndex(item => item.id === id)
        if (position < 0) {
          history = [conversation, ...history]
          position = 0
        }
      }
      status = 'Conversation renamed'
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
    if (navigating || generating || !conversation || !siblings.includes(event.id)) return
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
      // The insert can move the previous last item onto page two.
      const first = await session.list(0, signal)
      if (!active()) return
      filter = ''
      title = ''
      page = 0
      more = first.hasMore
      history = first.conversations
      const index = history.findIndex(item => item.id === created.id)
      if (index < 0) history = [created, ...history]
      show(created, Math.max(0, index))
      status = 'Conversation created'
    })
  }

  function branchAction() {
    if (editing) {
      edit = null
      editFiles = []
      status = stale ? 'Original draft restored. Refresh before retrying.' : 'Edit cancelled. Original draft restored.'
    } else if (message.from === 'user') {
      edit = message.content
      editFiles = message.files ?? []
      status = 'Edit the message below. Sending creates a new branch.'
    } else {
      send(true)
    }
  }

  function setAttachments(next) {
    if (editing) editFiles = next
    else files = next
  }

  function resetTools() {
    tools = []
    toolIndex = 0
    selectedTools = []
  }

  function discoverTools() {
    if (!conversation || navigating || readOnly) return
    resetTools()
    run('Loading tool servers…', async (signal, active) => {
      const current = models.find(m => m.id === conversation.model)
      let overrides = {}
      try { overrides = await session.toolsOverrides(signal) }
      catch (error) {
        // Deployments without a settings endpoint still advertise model flags.
        if (error.status !== 404) throw error
      }
      if (!active()) return
      if (!supportsTools(current, overrides)) {
        status = 'Tools are unavailable for this model.'
        return
      }
      const catalog = await session.servers(signal)
      if (!active()) return
      tools = catalog
      status = tools.length ? caption(tool.name + ' · ' + tool.url) : 'No available tool servers.'
    })
  }

  function cycleTool() {
    toolIndex = (toolIndex + 1) % tools.length
    status = caption(tool.name + ' · ' + tool.url)
  }
  function toggleTool() {
    if (busy || !tool || readOnly) return
    selectedTools = selectedTools.includes(tool) ? selectedTools.filter(t => t !== tool) : [...selectedTools, tool]
    status = selectedTools.length ? 'Enabled for this conversation · ' + caption(selectedTools.map(t => t.name).join(', '))
      : 'All tool servers disabled'
  }
  async function attach() {
    if (busy || !conversation || readOnly || attachments.length >= maxFiles) return
    choosing = true
    busy = true
    status = 'Choose a text document or supported image up to 1 MiB.'
    try {
      const local = await chooseFile({ title: 'Attach a file' })
      if (!local) {
        status = 'File selection cancelled'
        return
      }
      const file = snapshot(local, models.find(m => m.id === conversation.model))
      setAttachments([...attachments, file])
      status = 'Attached ' + file.name + ' · Send to upload'
    } catch (error) {
      status = error.code === 'CHAT_ATTACHMENT' ? error.message : 'Could not open this file.'
    } finally {
      choosing = false
      busy = false
    }
  }

  function send(retryAssistant = false) {
    const inputs = retryAssistant ? undefined : (edit ?? draft)
    if ((!retryAssistant && !inputs.trim()) || !conversation || readOnly || busy || generating || waiting) return
    const retry = retryAssistant || editing
    if (!retryAssistant && !fitsModel(attachments, models.find(m => m.id === conversation.model))) {
      status = 'Remove unsupported images before sending to this model.'
      return
    }
    const id = conversation.id
    const parent = retry ? message.id : path.at(-1)?.id
    run('Generating…', async (signal, active) => {
      let tokens = ''
      truncateAt = retry ? cursor : -1
      const prefix = (retryAssistant ? '' : '\n\nYou\n' + inputs) + '\n\nAssistant\n'
      generating = prefix
      offset = 0
      const generationId = process.getBuiltinModule('node:crypto').randomUUID()
      generation = { id, generationId, seenContentLength: 0 }
      const payload = { inputs, id: parent, generationId, is_retry: retry, files: retryAssistant ? [] : uploadOrder,
        servers: selectedTools }
      const calls = new Map()
      const result = await session.send(id, payload, update => {
        if (!active()) return
        if (update.type === 'tool' && typeof update.uuid === 'string' && update.uuid.length <= 256 &&
            ['call', 'eta', 'progress', 'result', 'error'].includes(update.subtype)) {
          // Only keep each call's most recent progress event. Some tools
          // report thousands of updates between two generated text tokens.
          if (!calls.has(update.uuid)) calls.set(update.uuid, new Map())
          calls.get(update.uuid).set(update.subtype, update)
          if (calls.size > 24) calls.delete(calls.keys().next().value)
          liveTools = Array.from(calls.values()).flatMap(parts => Array.from(parts.values()))
          return
        }
        if (update.type === 'stream') tokens += update.token
        if (update.type === 'finalAnswer') tokens = update.text
        generation.seenContentLength = tokens.length
        generating = prefix + tokens
      }, signal)
      if (!active()) return
      generation = null
      generating = prefix + result.text
      if (!retry) { draft = ''; files = [] }
      edit = null
      // The server owns message IDs. Refresh before allowing another turn.
      const saved = await session.get(id, signal)
      if (!active()) return
      const savedDraft = draft
      const savedFiles = files
      install(saved)
      draft = savedDraft
      files = savedFiles
      status = result.interrupted ? 'Generation interrupted' : 'Reply received'
    })
  }
</script>

<div class="workspace">
  <section class="toolbar">
    <input aria-label="Chat UI server" value={server} disabled={locked || navigating}
      oninput={e => changeServer(e.target.value)} />
    <button class="compact" onclick={connect} disabled={navigating || !server.trim()}>Connect</button>
    <button class="compact" onclick={cancel} disabled={!busy || choosing}>Cancel</button>
  </section>
  <p class="hint">{status}</p>
  <section>
    <button class="compact" onclick={() => move(-1)} disabled={navigating || (page === 0 && position <= 0)}>Newer chat</button>
    <button class="compact" onclick={() => move(1)} disabled={navigating || (!more && position + 1 >= history.length)}>Older chat</button>
    <button class="compact" onclick={() => move(0)} disabled={navigating || !conversation}>Refresh</button>
    <p>{connected ? (filter ? 'Results' : 'Page ' + (page + 1)) + '   ·   ' + (position + 1) + ' of ' + history.length : 'Disconnected'}</p>
    <button class="compact" onclick={() => { setAttachments(attachments.slice(0, -1)); status = 'Last attachment removed' }}
      disabled={busy || !attachments.length}>Remove last</button>
    <button class="compact" onclick={attach} disabled={busy || !conversation || readOnly || attachments.length >= maxFiles}>Attach file</button>
  </section>
  <section>
    <input aria-label="Conversation title" value={title} disabled={!connected || navigating}
      oninput={e => title = e.target.value} />
    <button class="compact" onclick={() => search(title.trim())} disabled={navigating || !connected || !title.trim()}>Find title</button>
    <button class="compact" onclick={() => search('')} disabled={navigating || !connected}>All chats</button>
    <button class="compact" onclick={rename} disabled={navigating || !conversation || readOnly || !title.trim()}>Rename</button>
    <button class="compact" onclick={branchAction} disabled={busy || !conversation || readOnly || !canBranch || ((waiting || !!generating) && !editing)}>
      {editing ? 'Cancel edit' : message.from === 'assistant' ? 'Retry reply' : 'Edit turn'}
    </button>
  </section>
  <p class="heading">{caption(conversation?.title) || (conversation ? 'New conversation' : 'Chat UI')}</p>
  <p class="hint">{attachments.length ? 'To send (' + attachments.length + ') · ' + uploadOrder.map(f => f.name).join(' · ')
    : caption(conversation?.model) || 'Connect to a Chat UI deployment to load your conversations.'}</p>
  <section>
    <button class="compact" onclick={discoverTools} disabled={navigating || readOnly || !conversation}>
      {tools.length ? 'Reload tools' : 'Load tools'}
    </button>
    <button class="compact" onclick={cycleTool} disabled={busy || tools.length < 2}>Next server</button>
    <p class="hint">{tool ? (toolIndex + 1) + ' / ' + tools.length + ' · ' + tool.name + ' · ' + selectedTools.length + ' enabled' : 'Tool servers off'}</p>
    <button class="compact" onclick={toggleTool} disabled={busy || !tool || readOnly}>
      {selectedTools.includes(tool) ? 'Disable tool' : 'Enable tool'}
    </button>
    <button class="compact" onclick={() => toolDetails = !toolDetails} disabled={!conversation}>
      {toolDetails ? 'Hide details' : 'Tool details'}
    </button>
  </section>
  <textarea readonly aria-label="Conversation" value={displayed}></textarea>
  <section>
    <button class="compact" onclick={() => offset = offset + 1} disabled={part === 0}>Earlier text</button>
    <button class="compact" onclick={() => offset = offset - 1} disabled={part === last}>Later text</button>
    <button class="compact" onclick={() => cursor = cursor - 1} disabled={navigating || cursor <= 0}>Prior turn</button>
    <button class="compact" onclick={() => cursor = cursor + 1} disabled={navigating || cursor + 1 >= path.length}>Later turn</button>
    <p class="hint">{path.length ? 'Turn ' + (cursor + 1) + ' of ' + path.length + ' · ' + message.from : 'No turns'}</p>
  </section>
  <Alternatives {message} alternatives={siblings} loading={navigating || !!generating} onshowAlternateMsg={branch} />
  <textarea aria-label="Message" value={edit ?? draft} disabled={busy || !conversation || readOnly}
    oninput={e => { if (editing) edit = e.target.value; else draft = e.target.value }}></textarea>
  <section>
    <button onclick={() => send()} disabled={busy || waiting || !conversation || readOnly || !!generating || !(edit ?? draft).trim()}>{editing ? 'Send as branch' : 'Send message'}</button>
    <button class="compact" onclick={() => model = (model + 1) % models.length} disabled={busy || models.length < 2}>Next model</button>
    <button class="compact" onclick={start} disabled={navigating || !models.length}>New chat</button>
    <p class="hint">{credentials.token ? 'Read-only token session' : (caption(models[model]?.id) || 'No model selected')}</p>
  </section>
</div>
