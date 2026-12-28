<script>
  import Alternatives from './upstream/src/lib/components/chat/Alternatives.svelte'
  import { saveComposerDraft, takeComposerDraft } from './upstream/src/lib/stores/composerDrafts.ts'
  import { createClient, messagePath } from './api.js'
  import { caption, chunk, chunkSize } from './display.js'
  import { isConversationGenerationActive, isTurnSubscribable, turnStateOf } from './upstream/src/lib/utils/generationState.ts'
  import { reconnectBackoffMs } from './upstream/src/lib/utils/streamReconnect.ts'
  import { activeTurn, recoverPost, replayMessage, replyStatus, settledReply, toolEvents } from './replay.js'
  import { fitsModel, maxFiles, reusable, snapshot } from './attachments.js'
  import { supportsTools } from './tools.js'
  import { formatTools } from './tool-display.js'
  import { pendingQuestions } from './elicitation.js'
  import Question from './Question.svelte'
  import { previewAttachment } from './preview.js'
  import { imageFrame } from './image-codec.js'
  import { choices, downloadWriter, matchChoice } from './files.js'
  import HistoryRow from './history-row.svelte'
  import { historyPage, historyDetail, historyTitle, rowsPerPage } from './history.js'
  import { matchPosition, matchSplit, searchMessages, transcriptChunk } from './search.js'
  import ModelCard from './ModelCard.svelte'
  import { turnEnded } from './model-api.js'
  import { capabilities, cardsPerPage, checkMissingModel, modelDescription, modelName, modelPage, providerLabel } from './models-view.js'

  let { endpoint = '', credentials: startup = {}, testSession = false, chooseFile, chooseFolder, addShortcut } = $props()
  let credentials = $state.raw({ ...startup })
  let tokenSession = $state(!!startup.token)
  let accountOpen = $state(false)
  let tokenInput = $state('')
  let profileView = $state.raw(null)
  let accountTarget = $state('')
  let loginRequired = $state(false)
  let accountId
  let leaving = $state('')
  let signingOut = $state(false)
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
  let subscription = $state.raw(null)
  let replayRunning = $state(false)
  let preview = $state.raw(null)
  let waiting = $derived(stale || !!subscription || running(conversation) || !!replayTarget(conversation))
  let offset = $state(0)
  let split = $state(0)
  let locked = $derived(!!(tokenSession || credentials.cookie || testSession))
  let viewOnly = $derived(tokenSession || loginRequired)
  let accessHint = $derived(loginRequired ? 'Sign in required' : 'Read-only token session')
  let readOnly = $derived(viewOnly || !!conversation?.shared || !!conversation?.managedBy ||
    !!conversation?.slackThreadUrl || !!conversation?.automationRepoUrl || !!conversation?.mlAssistant)
  let canStop = $derived(!busy && !readOnly && replayRunning && !!subscription &&
    path.some(m => m.id === subscription.messageId))
  let message = $derived(path[cursor] ?? { id: '' })
  let siblings = $derived(path[cursor - 1]?.children ?? [message.id])
  let savedText = $derived(transcript(truncateAt < 0 ? path : path.slice(0, truncateAt), toolDetails, preview))
  let streamTools = $derived(formatTools(liveTools, toolDetails))
  let text = $derived(savedText + generating + (streamTools ? '\n' + streamTools : ''))
  let canBranch = $derived(message.from === 'assistant' || (message.from === 'user' &&
    reusable(message.files) && message.content.length <= 65535 && !message.content.includes('\0') &&
    message.content.isWellFormed()))
  let last = $derived(Math.max(0, Math.ceil(split / chunkSize) + Math.ceil((text.length - split) / chunkSize) - 1))
  let part = $derived(Math.max(0, last - offset))
  let displayed = $derived(transcriptChunk(text, part, split))
  const selections = new Map()
  let session = $state.raw(null)
  let request = null
  let scope = ''
  let draftScope = ''
  let generation = $state.raw(null)

  let settingsOpen = $state(false)
  let shareOpen = $state(false)
  let sharePhase = $state('')
  let shareInput = $state('')
  let publicLink = $state('')
  let shared = $state.raw(null)
  let publicPath = $state.raw([])
  let publicCursor = $state(0)
  let publicPage = $state(0)
  let shareWrite = $state('')
  let publicTurn = $derived(publicPath[publicCursor] ?? { id: '' })
  let publicSiblings = $derived(publicPath[publicCursor - 1]?.children ?? [publicTurn.id])
  let publicText = $derived(transcript(publicPath, false, null))
  let publicLast = $derived(Math.max(0, Math.ceil(publicText.length / chunkSize) - 1))
  let canShare = $derived(!!conversation && !readOnly && !waiting && !navigating &&
    !generating && path.some(m => m.from === 'user') && turnEnded(conversation))
  let filesOpen = $state(false)
  let fileAction = $state('')
  let historyOpen = $state(false)
  let historyRows = $state.raw(null)
  let historyQuery = $state('')
  let historyOffset = $state(0)
  let messageHits = $state.raw(null)
  let scanning = $state(false)
  let historyView = $derived(historyPage(messageHits ?? historyRows ?? [], historyQuery, historyOffset, !!messageHits))
  let confirmation = $state.raw(null)
  let deleting = $state(false)
  let uncertainDelete = $state(false)
  let current = $derived(conversation?.id)
  let modelsOpen = $state(false)
  let modelQuery = $state('')
  let modelOffset = $state(0)
  let modelView = $derived(modelPage(models, modelQuery, modelOffset))
  let chosen = $derived(models[model]?.id)
  let detail = $state.raw(null)
  let replacement = $state.raw(null)
  let modelCheck = $state.raw(null)
  let changingModel = $state(false)
  let unconfirmedModel = $state(false)
  let choosingDefault = $state(false)
  let unconfirmedDefault = $state(false)
  let unavailable = $derived(!!conversation && modelCheck?.id === conversation.model && modelCheck.unavailable === true)
  let unknownModel = $derived(!!conversation && modelCheck?.id === conversation.model && modelCheck.unavailable === false)
  let blockedModel = $derived(unavailable || unknownModel || unconfirmedModel)
  let canReplace = $derived(!!detail && unavailable && !readOnly && turnEnded(conversation) && !waiting && !generating && !navigating)
  let modelHint = $derived(unconfirmedModel ? 'Model change unconfirmed · Refresh this chat.' :
    unavailable ? 'Model unavailable · ' + caption(conversation?.model) + (readOnly ? '' :
      !turnEnded(conversation) ? ' · Refresh after the turn ends.' : modelsOpen ? '' : ' · Open Models to choose a replacement.') :
    unknownModel ? 'Could not verify this model. Reload Models to check availability.' : '')
  let downloads = $state.raw([])
  let selectedFile = $state(0)
  let download = $derived(downloads[selectedFile])
  let directory = $state('')
  let filename = $state('')

  // A public preview has its own branch and cursor. Never install its
  // messages into the private history or touch the current composer.
  function sharePanel(open) {
    if (busy) return
    shareOpen = open
    sharePhase = ''
    shareInput = ''
    publicLink = ''
    shared = null
    publicPath = []
    publicPage = publicCursor = 0
    status = open ? 'Share a conversation or open a link from this server.' : 'Closed sharing'
  }
  function askShare() {
    if (!canShare) return
    sharePhase = 'confirm'
    status = 'Review the whole conversation before creating a public link.'
  }
  function createLink() {
    if (sharePhase !== 'confirm' || !canShare) return
    const leaf = path.at(-1)?.id
    shareWrite = 'publish'
    run('Creating a public snapshot…', async (signal, active) => {
      const result = await session.share(conversation, leaf, signal)
      if (!active()) return
      publicLink = result.url
      sharePhase = 'link'
      status = 'Public link ready'
    })
  }
  function publicBranch(id) {
    if (!shared || busy || !publicSiblings.includes(id)) return
    publicPath = messagePath(shared.chat, id)
    publicCursor = Math.max(0, publicPath.findIndex(m => m.id === id))
    publicPage = 0
  }
  function previewLink() {
    if (busy || !shareInput.trim()) return
    run('Opening shared conversation…', async (signal, active) => {
      const result = await session.openShare(shareInput.trim(), signal)
      if (!active()) return
      const chain = messagePath(result.chat, result.leafId)
      publicPath = chain
      shared = result
      publicPage = 0
      publicCursor = Math.max(0, chain.length - 1)
      for (let i = 1; i < chain.length; i++) {
        if (chain[i - 1].children?.length > 1) publicCursor = i
      }
      sharePhase = 'preview'
      status = 'Viewing shared conversation'
    })
  }
  function importLink() {
    if (busy || !shared || viewOnly || sharePhase !== 'preview') return
    const leaf = publicPath.at(-1)?.id
    const selected = publicTurn.id
    shareWrite = 'import'
    run('Importing the shared conversation…', async (signal, active) => {
      const link = await session.share(shared.chat, leaf, signal)
      if (!active()) return
      const { chat } = await session.importShare(link.url, signal)
      if (!active()) return
      shareWrite = 'imported'
      const check = await checkMissingModel(session, models, chat, signal)
      if (!active()) return
      // Reuse may put the imported conversation far down the index.
      // Preserve a verified copy even if the listing is still stale.
      let rows
      try { rows = await session.history(signal) } catch { /* Keep the confirmed chat. */ }
      if (!active()) return
      remember()
      install(chat, selected, leaf)
      modelCheck = check
      history = rows?.some(row => row.id === chat.id) ? rows : [chat, ...(rows ?? [])]
      position = history.findIndex(row => row.id === chat.id)
      page = 0
      more = false
      filter = title = ''
      shareOpen = false
      sharePhase = shareInput = publicLink = ''
      shared = null
      publicPath = []
      status = rows ? 'Conversation imported' : 'Conversation imported. Reload history to browse other chats.'
    })
  }

  let media = $state.raw(null)
  let frame = $state.raw(null)
  let zoom = $state(1)
  let panX = $state(0)
  let panY = $state(0)
  let panLimit = $derived(2 * (zoom - 1))
  let mediaPage = $state(0)
  let mediaPages = $derived(Math.max(1, Math.ceil((media?.text?.length || 0) / chunkSize)))

  function closePreview() {
    if (busy) stop('Preview cancelled')
    frame?.dispose()
    frame = media = null
    mediaPage = 0
    status = 'Choose a file to preview or save.'
  }
  $effect(() => {
    if (!media || !addShortcut) return
    // GDK_KEY_Escape, matching ImageLightbox.svelte at the pinned revision.
    return addShortcut(0xff1b, 0, closePreview)
  })
  function removeDraftFile() {
    const index = download?.draft
    if (busy || index === undefined || attachments[index] !== download.file) return
    setAttachments(attachments.filter((_, i) => i !== index))
    downloads = choices(conversation, path, attachments)
    selectFile(Math.min(index, downloads.length - 1))
    status = 'Removed from draft. Saved messages are unchanged.'
  }
  function previewFile() {
    const file = download?.file
    if (!file || busy) return
    fileAction = 'preview'
    run('Opening preview…', async (signal, active) => {
      const result = await previewAttachment(session, conversation?.id, file, signal)
      if (!active()) return
      const next = result.kind === 'image' ? await imageFrame(result, 1, 0, 0, signal) : null
      if (!active()) { next?.dispose(); return }
      zoom = 1
      panX = panY = mediaPage = 0
      frame = next
      media = next ? { ...result, width: next.width, height: next.height } : result
      status = result.kind === 'text' ? 'Text preview' : 'Image preview'
    })
  }
  function reposition(scale, x, y) {
    if (!frame || busy) return
    run('Rendering image…', async (signal, active) => {
      const next = await imageFrame(media, scale, x, y, signal)
      if (!active()) { next.dispose(); return }
      const previous = frame
      frame = next
      zoom = scale
      panX = x
      panY = y
      previous.dispose()
      status = 'Image preview'
    })
  }
  function scaleTo(scale) {
    const axis = pos => zoom === 1 ? scale - 1 : Math.round(pos * (scale - 1) / (zoom - 1))
    reposition(scale, axis(panX), axis(panY))
  }

  function selectFile(index) {
    selectedFile = index
    filename = downloads[index].name
    status = downloads[index].kind === 'file' ? 'Preview this attachment or save a copy.' :
      'Choose a destination and a new filename.'
  }
  function openFiles() {
    downloads = choices(conversation, path, attachments)
    selectFile(0)
    filesOpen = true
  }
  function refreshFiles() {
    if (!filesOpen) return
    const list = choices(conversation, path, attachments)
    const index = matchChoice(list, download)
    downloads = list
    if (index >= 0) {
      selectedFile = index
      return
    }
    if (fileAction) stop('Files changed')
    if (media) closePreview()
    selectFile(0)
    status = 'The selected attachment is no longer on this branch. Choose a file again.'
  }
  function closeFiles() {
    filesOpen = false
    downloads = []
    status = 'Closed files'
  }
  async function browse() {
    choosing = true
    busy = true
    try {
      const chosen = await chooseFolder({ title: 'Save files in' })
      if (chosen && Array.from(chosen).length <= 1024) directory = chosen
      else if (chosen) status = 'The selected folder path is too long.'
    } catch { status = 'Unable to open the folder chooser.' }
    finally { choosing = false; busy = false }
  }
  function saveFile() {
    const item = download
    if (!item || busy) return
    fileAction = 'save'
    run('Downloading…', async (signal, active) => {
      const save = downloadWriter(directory, filename, item)
      const bytes = item.kind === 'archive' ? await session.exportArchive(signal)
        : item.kind === 'trace' ? await session.exportTrace(conversation.id, signal)
        : await session.downloadAttachment(conversation?.id, item.file, signal)
      if (!active()) return
      save(bytes)
      status = 'Saved ' + bytes.length + ' bytes'
    })
  }
  let savedSettings = $state.raw(null)
  let form = $state.raw(null)
  let changes = $state.raw({})
  let settingIndex = $state(0)
  let selectedModel = $derived(models[settingIndex])
  let target = $derived(selectedModel?.id)
  let account = $state('')
  let huggingChat = $state(null)
  let providers = $state.raw([])
  let promptEnabled = $derived(option('customPromptsEnabled') ?? option('customPrompts') !== undefined)
  let promptTooLong = $derived((option('customPrompts')?.length ?? 0) > 65535)

  function option(key) {
    const map = form?.[key]
    return map && Object.hasOwn(map, target) ? map[target] : undefined
  }
  function field(key, value) {
    changes = { ...changes, [key]: value }
    form = { ...form, [key]: value }
  }
  function override(key, value) {
    const values = { ...form[key] }
    if (value == null) delete values[target]
    else values[target] = value
    changes = { ...changes, [key]: { ...changes[key], [target]: value ?? null } }
    form = { ...form, [key]: values }
  }
  function nextOption(key, values = [undefined, true, false]) {
    override(key, values[(values.indexOf(option(key)) + 1) % values.length])
  }
  function label(key) {
    const value = option(key)
    return value === undefined ? 'Default' : value ? 'On' : 'Off'
  }

  function currentModel() {
    const found = models.find(m => m.id === conversation?.model) ??
      (modelCheck?.id === conversation?.model ? modelCheck?.detail : undefined)
    const overrides = savedSettings?.multimodalOverrides
    return found && overrides && Object.hasOwn(overrides, found.id) ?
      { ...found, multimodal: overrides[found.id] } : found
  }
  function applySettings(next) {
    savedSettings = next
    model = models.findIndex(m => m.id === next.activeModel)
    unconfirmedDefault = false
    if (!supportsTools(currentModel(), next.toolsOverrides)) resetTools()
  }

  async function readConversation(id, signal, active) {
    const chat = await session.get(id, signal)
    if (active() && !viewOnly) {
      const check = await checkMissingModel(session, models, chat, signal)
      if (active()) modelCheck = check
    }
    return chat
  }

  function modelList() {
    detail = null
    status = 'Models loaded'
  }
  function reloadModels() {
    if (navigating || !connected || replacement) return
    if (!modelsOpen) {
      modelQuery = ''
      modelOffset = 0
      modelsOpen = true
    }
    detail = null
    run('Loading models…', async (signal, active) => {
      const rows = await session.models(signal)
      if (!active()) return
      const check = await checkMissingModel(session, rows, conversation, signal)
      if (!active()) return
      let profile = null
      if (!viewOnly) {
        try { profile = await session.settings(signal) }
        catch (error) { if (unconfirmedDefault) throw error }
      }
      if (!active()) return
      // Keep a temporary Next model choice by ID, even if the server has
      // reordered its catalog. Never slide into a replacement by index.
      const previous = chosen
      const temporary = !unconfirmedDefault && previous && previous !== savedSettings?.activeModel
      models = rows
      modelCheck = check
      if (profile) applySettings(profile)
      if (temporary || !profile) model = rows.findIndex(row => row.id === previous)
      if (!supportsTools(currentModel(), savedSettings?.toolsOverrides)) resetTools()
      modelOffset = modelView.first
      status = 'Models loaded'
    })
  }
  function closeModels() {
    modelsOpen = false
    modelQuery = ''
    detail = null
    status = modelHint || (unconfirmedDefault ? 'Default model unconfirmed. Reload settings.' : 'Closed models')
  }
  function inspectModel(item) {
    if (busy || !models.includes(item)) return
    run('Loading model details…', async (signal, active) => {
      const data = await session.modelDetails(item.id, signal)
      if (!active()) return
      detail = { ...item, ...data }
      status = 'Model details loaded'
    })
  }
  function chooseModel() {
    if (busy || viewOnly || !detail || replacement) return
    const id = detail.id
    choosingDefault = true
    unconfirmedDefault = true
    run('Saving the default model…', async (signal, active) => {
      const settings = await session.subscribeModel(id, signal)
      if (!active()) return
      applySettings(settings)
      closeModels()
      status = 'Model selected · ' + caption(id)
    })
  }
  function askReplacement() {
    if (!canReplace || replacement) return
    replacement = { chat: conversation, model: detail.id }
    status = 'Only this conversation will change. Your default for new chats stays the same.'
  }
  function keepModel() {
    replacement = null
    status = 'Replacement cancelled'
  }
  function replaceModel() {
    if (!canReplace || !replacement || replacement.chat !== conversation || detail.id !== replacement.model) return
    const { chat, model: id } = replacement
    replacement = null
    changingModel = true
    unconfirmedModel = true
    run('Changing the conversation model…', async (signal, active) => {
      const saved = await session.replaceModel(chat, id, signal)
      if (!active()) return
      // The server backfills the producer on older replies. Use its verified
      // messages and the original branch selection, without sending a draft.
      const composer = { draft, files, offset }
      show(saved, position)
      draft = composer.draft
      files = composer.files
      offset = Math.min(composer.offset, last)
      modelCheck = null
      history = history.map(row => row.id === saved.id ? { ...row, model: saved.model, modelId: saved.model } : row)
      closeModels()
      status = 'Conversation model replaced · ' + caption(saved.model)
    })
  }

  async function loadProviders(signal, active) {
    providers = []
    if (!huggingChat || !target || selectedModel.isRouter) return
    let choices = []
    try { choices = await session.providers(target, signal) } catch {}
    if (active()) providers = Array.from(new Set(['auto', 'preferred', 'fastest', 'cheapest', ...choices]))
  }
  function preferences() {
    if (navigating || !session || viewOnly) return
    run('Loading settings…', async (signal, active) => {
      let hosted = null
      const access = await session.sessionAccess(signal)
      if (!active() || !sameIdentity(access.user)) return
      loginRequired = access.loginRequired
      if (loginRequired) {
        status = 'Sign in to change settings.'
        return
      }
      const who = access.user ? caption(access.user.username) || 'Signed in' : 'Guest'
      try { hosted = await session.isHuggingChat(signal) } catch {}
      if (!active()) return
      // Keep UI edits and the API's conflict baseline in sync on cancellation.
      const next = await session.settings(signal)
      if (!active()) return
      huggingChat = hosted
      account = who
      form = next
      changes = {}
      const activeIndex = models.findIndex(m => m.id === next.activeModel)
      settingIndex = activeIndex < 0 ? Math.max(0, model) : activeIndex
      applySettings(next)
      settingsOpen = true
      await loadProviders(signal, active)
      if (!active()) return
      status = 'Save to update this Chat UI profile. The system prompt applies to new conversations.'
    })
  }
  function nextModel() {
    settingIndex = (settingIndex + 1) % models.length
    field('activeModel', models[settingIndex].id)
    if (huggingChat) run('Loading providers…', async (signal, active) => {
      await loadProviders(signal, active)
      if (active()) status = 'Choose a provider for this model.'
    })
  }
  function saveSettings() {
    run('Saving settings…', async (signal, active) => {
      const next = await session.saveSettings(changes, signal)
      if (!active()) return
      applySettings(next)
      settingsOpen = false
      changes = {}
      form = null
      status = 'Settings saved'
    })
  }
  function discardSettings() {
    changes = {}
    form = null
    settingsOpen = false
    status = 'Closed settings without saving'
  }

  // A blocking tool may wait inside the original POST. Its answer must be
  // able to use a second connection even while the composer is locked.
  let liveQuestions = $state.raw([])
  let acknowledged = $state.raw([])
  let unconfirmed = $state.raw([])
  let selectedQuestion = $state.raw(null)
  let answering = $state.raw(null)
  let questionNote = $state('')
  let questionIndex = $state(0)
  let clock = $state(Date.now())
  let pendingResume = $state.raw(null)
  let openQuestions = $derived.by(() => {
    if (stale || readOnly || !conversation) return []
    const branch = truncateAt < 0 ? path : path.slice(0, truncateAt)
    const messages = liveQuestions.length ? [...branch, { id: 'live', from: 'assistant', updates: liveQuestions }] : branch
    return pendingQuestions(messages, preview, clock).filter(q =>
      !acknowledged.includes(q.elicitationId) && !unconfirmed.includes(q.elicitationId))
  })
  let currentQuestion = $derived(openQuestions[questionIndex % Math.max(openQuestions.length, 1)])
  // A foreground stream may deliberately wait for a tool's answer. Extend
  // that stream's deadline once per expiry, bounded by the server's hour.
  $effect(() => {
    if (!generation || !request) return
    let until = 0
    for (const item of openQuestions) {
      if (item.messageId === 'live' || item.messageId === generation.messageId) {
        until = Math.max(until, item.expiresAt ?? generation.questionLimit)
      }
    }
    until = Math.min(until, generation.questionLimit)
    if (until !== request.questionUntil) {
      request.questionUntil = until
      request.renew(Math.max(120000, until - Date.now() + 5000))
    }
  })
  $effect(() => {
    const next = openQuestions.map(q => q.expiresAt).filter(Boolean).sort((a, b) => a - b)[0]
    if (!next) return
    const timer = setTimeout(() => clock = Date.now(), Math.min(60000, Math.max(1, next - Date.now() + 1)))
    return () => clearTimeout(timer)
  })
  $effect(() => {
    if (selectedQuestion && !answering && !findQuestion(selectedQuestion)) {
      selectedQuestion = null
      status = 'The question closed or changed. Check the conversation.'
    }
  })
  function findQuestion(question) {
    const latest = openQuestions.find(q => q.elicitationId === question.elicitationId)
    if (!latest || latest.expiresAt <= Date.now()) return
    // The server assigns the real message ID after a streaming POST.
    const comparable = question.messageId === 'live' ? { ...latest, messageId: 'live' } : latest
    if (JSON.stringify(question) === JSON.stringify(comparable)) return latest
  }
  function ask() {
    if (!currentQuestion || answering || pendingResume || (busy && !generation)) return
    questionNote = ''
    selectedQuestion = currentQuestion
  }
  function clearQuestion() {
    if (answering) return
    selectedQuestion = null
    questionNote = ''
  }
  function scrubAnswers() {
    answering?.controller.abort()
    answering = selectedQuestion = pendingResume = null
    liveQuestions = acknowledged = unconfirmed = []
    questionNote = ''
    questionIndex = 0
  }
  function liveUpdate(update) {
    if (update.type === 'elicitation' || update.type === 'turnState') liveQuestions = [...liveQuestions, update]
    if (update.type === 'finalAnswer' || (update.type === 'status' && update.status === 'error') ||
        (update.type === 'turnState' && ['failed', 'done'].includes(update.state))) liveQuestions = []
  }
  async function submitAnswer(question, payload) {
    const latest = findQuestion(question)
    if (pendingResume || answering || readOnly || !latest || !current || (busy && !generation)) return
    const controller = new AbortController()
    const task = { controller, client: session, id: current }
    answering = task
    const timeout = setTimeout(() => controller.abort(), 15000)
    const valid = () => answering === task && session === task.client && current === task.id
    try {
      const receipt = await session.answer(current, latest, payload, selectedTools, controller.signal)
      if (!valid()) return
      acknowledged = [...acknowledged, latest.elicitationId]
      questionIndex = 0
      selectedQuestion = null
      status = receipt.already ? 'Already answered. Following the existing reply.' :
        receipt.action === 'accept' ? 'Answer received' : receipt.action === 'cancel' ? 'Request dismissed' : 'Request declined'
      if (receipt.resume) {
        pendingResume = { ...task, receipt, question: latest, owner: request }
        continueAnswer()
      } else if (!busy && subscription?.messageId !== latest.messageId) {
        // The server owns assistant continuations. Never POST a second turn.
        move(0)
      }
    } catch (error) {
      if (!valid()) return
      if (error.status === 400 || error.status === 422) {
        questionNote = 'The server rejected this answer. Go back and check each field.'
      } else {
        selectedQuestion = null
        unconfirmed = [...unconfirmed, latest.elicitationId]
        status = (error.status ? httpStatus(error.status) : 'Answer unconfirmed.') + ' Refresh before trying again.'
      }
    } finally {
      clearTimeout(timeout)
      if (valid()) answering = null
    }
  }
  function continueAnswer(owner = null) {
    if (!pendingResume || request || pendingResume.owner !== owner) return
    const { id, client, receipt, question } = pendingResume
    pendingResume = null
    if (session !== client || id !== current || readOnly) return
    const turn = path.find(m => m.id === question.messageId) || path.find(m =>
      m.updates?.some(u => u.type === 'elicitation' && u.request?.elicitationId === question.elicitationId))
    const project = turn && replayMessage(turn)
    detach()
    run('Continuing the tool call…', async (signal, active) => {
      const generationId = process.getBuiltinModule('node:crypto').randomUUID()
      generation = { id, generationId, seenContentLength: turn?.content.length || 0,
        messageId: turn?.id, questionLimit: Date.now() + 3600000 }
      let result
      try {
        result = await client.resume(receipt, generationId, update => {
          if (!active()) return
          const next = project?.(update)
          if (next) {
            preview = next
            generation.seenContentLength = next.content.length
          } else if (!project) liveUpdate(update)
        }, signal)
      } catch (error) {
        if (!active()) return
        if (error.code !== 'CHAT_DISCONNECTED') { stale = true; throw error }
      }
      if (!active()) return
      generation = null
      stale = true
      const saved = await client.get(id, signal)
      if (!active()) return
      remember()
      install(saved, turn?.id, path.at(-1)?.id)
      status = subscription ? 'Following reply…' : result ? replyStatus(saved, generationId, result) : 'Conversation refreshed'
    })
  }

  function running(chat) {
    if (!chat) return false
    if (chat.turnState?.status) return chat.turnState.status === 'running'
    return isConversationGenerationActive(chat.messages)
  }

  function replayTarget(chat) {
    if (!chat || chat.shared || viewOnly) return
    const last = activeTurn(chat)
    if (!last?.generationId || last.interrupted) return
    // The state and message snapshots can be written in different commits.
    const state = chat.turnState
    if (state?.status && (!state.messageId || state.messageId === last.id)) {
      if (['running', 'waiting', 'awaiting_input'].includes(state.status)) return last
      const placeholder = state.status === 'done' && !last.content && !last.materializedSeq
      return (placeholder || turnStateOf(last)) && isTurnSubscribable(last) ? last : undefined
    }
    return isTurnSubscribable(last) ? last : undefined
  }

  function detach() {
    const previous = subscription
    subscription = null
    replayRunning = false
    preview = null
    previous?.controller.abort()
  }

  function httpStatus(code) {
    return 'Chat UI HTTP ' + code + (code === 401 ? ' · Check your session.'
      : code === 403 ? ' · Access denied.' : code === 429 ? ' · Rate limit reached.' : '')
  }

  // A second reader never owns the producer. Keep this subscription
  // separate from foreground operations, including typing and navigation.
  async function follow(chat) {
    const turn = replayTarget(chat)
    if (!turn || !session) return
    const client = session
    const controller = new AbortController()
    const { signal } = controller
    const task = { id: chat.id, messageId: turn.id, controller }
    subscription = task
    const active = () => subscription === task && session === client && conversation?.id === chat.id
    replayRunning = running(chat)
    function announce(text) {
      if (!busy && !accountOpen && !shareOpen && !historyOpen && !filesOpen && !modelsOpen && !settingsOpen) status = text
    }
    const project = replayMessage(turn)
    let pending, frame, timeout, failed = false
    function flush() {
      frame = undefined
      if (active() && pending) preview = pending
    }
    try {
      const end = await client.replay(chat.id, turn, update => {
        if (!active()) return
        if (update.type === 'status' && update.status === 'error') failed = true
        if (update.type === 'turnState') {
          replayRunning = update.state === 'running'
          if (update.state === 'failed') failed = true
          if (update.state === 'waiting') announce('Waiting for this turn to resume…')
          if (update.state === 'awaiting_input') announce('Waiting for input in Chat UI…')
          if (update.state === 'running') announce('Following reply…')
        }
        const projected = project(update)
        if (!projected) return
        pending = projected
        if (update.type === 'stream' && savedSettings?.streamingMode === 'smooth') {
          if (!frame) frame = setTimeout(flush, 24)
        } else {
          clearTimeout(frame)
          flush()
        }
      }, reconnectBackoffMs, signal)
      if (!active()) return
      // Stop is scoped to the conversation, not a specific producer.
      // Never offer it for a parked turn or during the final readback.
      replayRunning = false
      clearTimeout(frame)
      flush()
      timeout = setTimeout(() => controller.abort(), 15000)
      const { saved, reply } = await settledReply(client, chat.id, turn, replayTarget, reconnectBackoffMs, signal)
      if (!active()) return
      const selected = path[cursor]?.id
      const chain = messagePath(saved, path.at(-1)?.id)
      detach()
      conversation = saved
      path = chain
      refreshFiles()
      cursor = Math.max(0, chain.findIndex(m => m.id === selected))
      history = history.map(row => row.id === chat.id ? { ...row, title: saved.title } : row)
      if (replayTarget(saved)) {
        announce('Following reply…')
        void follow(saved)
      } else {
        announce(failed || end.status === 'error' || saved.turnState?.status === 'failed' ? 'Generation failed'
          : end.status === 'interrupted' || reply.interrupted ? 'Generation interrupted' : 'Reply received')
      }
    } catch (error) {
      if (!active()) return
      flush()
      subscription = null
      replayRunning = false
      stale = true
      announce((error.status ? httpStatus(error.status) : 'Reply stream interrupted.') + ' Refresh to reconnect.')
    } finally {
      clearTimeout(frame)
      clearTimeout(timeout)
    }
  }

  function restoreTranscript() {
    liveQuestions = []
    if (!generating) return
    generating = ''
    liveTools = []
    truncateAt = -1
    stale = true
  }

  function transcript(messages, detailed, overlay) {
    const body = messages.filter(m => m.from !== 'system').map(saved => {
      const m = saved.id === overlay?.id ? overlay : saved
      const who = m.from === 'user' ? 'You' : m.from === 'assistant' ? 'Assistant' : m.from
      const list = Array.isArray(m.files) ? m.files.slice(0, 100) : []
      const calls = m.from === 'assistant' ? formatTools(m.updates, detailed) : ''
      const producer = m.from === 'assistant' ? caption(m.routerMetadata?.model) : ''
      return who + '\n' + String(m.content ?? '') +
        list.map(f => '\nAttachment · ' + (caption(f?.name) || 'File')).join('') +
        (calls ? '\n' + calls : '') + (producer ? '\nProduced by · ' + producer : '')
    }).join('\n\n')
    return body
  }

  function stop(reason) {
    const previous = request
    if (!previous) return
    if (pendingResume?.owner === previous) pendingResume = null
    if (generation) {
      answering?.controller.abort()
      answering = selectedQuestion = null
      stale = true
    }
    request = null
    fileAction = ''
    generation = null
    restoreTranscript()
    clearTimeout(previous.timeout)
    previous.controller.abort()
    busy = false
    if (shareWrite === 'publish') sharePhase = 'unknown'
    if (signingOut) {
      signingOut = false
      discardSession()
      status = 'Sign-out unconfirmed. Local data cleared. Check the server session.'
      return
    }
    status = shareWrite === 'publish' ? 'Share creation unconfirmed. The snapshot may already be public.' :
      shareWrite === 'imported' ? 'Import confirmed. Open History to find the conversation.' :
      shareWrite === 'import' ? 'Import unconfirmed. Check History before retrying.' :
      changingModel ? 'Model change interrupted. Refresh this chat to check.' :
      choosingDefault ? 'Default model unconfirmed. Reload models to check.' :
      deleting ? 'Deletion interrupted. Refresh history to check the server.' :
      settingsOpen ? 'Operation interrupted. Reload settings to check what was saved.' : reason
    changingModel = false
    choosingDefault = false
    deleting = false
    shareWrite = ''
    scanning = false
  }
  $effect(() => () => { scrubAnswers(); detach(); stop('Closed'); frame?.dispose() })

  function cancel() {
    const point = canStop ? subscription : generation
    if (canStop) {
      detach()
      stale = true
    }
    stop(scanning ? 'Message search cancelled' : 'Cancelled. Refresh to check server state.')
    if (!point) return
    run('Stopping generation…', async (signal, active) => {
      await session.stop(point.id, point.generationId ? {
        generationId: point.generationId, seenContentLength: point.seenContentLength
      } : undefined, signal)
      if (!active()) return
      let updated = await session.get(point.id, signal)
      for (let attempt = 0; active() && running(updated) && attempt < 8; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 400))
        if (!active()) return
        updated = await session.get(point.id, signal)
      }
      if (!active()) return
      show(updated, position)
      const reply = updated.messages.find(m => m.from === 'assistant' &&
        (point.messageId ? m.id === point.messageId : m.generationId === point.generationId))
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
    const task = { controller, renew, questionUntil: 0 }
    function renew(delay = 120000) {
      clearTimeout(task.timeout)
      task.timeout = setTimeout(() => {
        if (request === task) stop('Timed out. Refresh to retry.')
      }, delay)
    }
    renew()
    request = task
    busy = true
    status = label
    const active = () => request === task
    try {
      await action(controller.signal, active, renew)
    } catch (error) {
      if (!active()) return
      if (pendingResume?.owner === task) pendingResume = null
      if (generation) stale = true
      restoreTranscript()
      status = ['CHAT_SETTINGS', 'CHAT_MODEL', 'CHAT_DOWNLOAD', 'PRIVATE_FILE', 'CHAT_SHARE', 'CHAT_SEARCH', 'CHAT_LIMIT', 'CHAT_ACCOUNT', 'CHAT_PREVIEW'].includes(error.code) ? error.message
        : error.status ? httpStatus(error.status)
        : 'Request failed. Check the server address, connection and Chat UI version.'
      if (shareWrite === 'publish' && error.uncertain) sharePhase = 'unknown'
      if (shareWrite === 'imported') status = 'Import confirmed. Open History to find the conversation.'
      else if (changingModel) status += ' Refresh this chat to check the model.'
      else if (choosingDefault) status += ' Reload models to check the default.'
      else if (deleting) status += ' Refresh history to check the server.'
      else if (stale && !historyOpen) status += editing ? ' Cancel edit and refresh before retrying.' : ' Refresh before retrying.'
    } finally {
      clearTimeout(task.timeout)
      if (active()) {
        fileAction = ''
        changingModel = false
        choosingDefault = false
        deleting = false
        shareWrite = ''
        scanning = false
        generation = null
        request = null
        busy = false
        continueAnswer(task)
      }
    }
  }

  function closeAccount() {
    tokenInput = ''
    leaving = ''
    profileView = null
    accountTarget = ''
    accountOpen = false
    status = connected ? 'Connected' : 'Connect to load your conversations.'
  }

  // Explicit local disconnect, confirmed logout and a change of identity
  // all invalidate the previous drafts, message selection and file chooser.
  function discardSession() {
    detach()
    session?.disconnect()
    session = null
    credentials = {}
    tokenSession = false
    loginRequired = false
    connected = false
    scope = draftScope = ''
    clearDrafts()
    install(null)
    resetTools()
    toolDetails = false
    history = []
    historyRows = messageHits = null
    historyQuery = modelQuery = ''
    more = false
    page = model = historyOffset = modelOffset = 0
    position = -1
    models = downloads = providers = []
    detail = replacement = modelCheck = savedSettings = huggingChat = form = null
    changes = {}
    unconfirmedDefault = uncertainDelete = false
    filename = directory = title = filter = account = ''
    profileView = null
    accountId = undefined
    shared = null
    publicLink = shareInput = ''
    publicPath = []
    closeAccount()
  }

  function sameIdentity(user) {
    if (accountId === undefined || accountId === (user?.id ?? null)) return true
    discardSession()
    status = 'Account changed. Reconnect to load the current session.'
    return false
  }

  function openAccount() {
    if (testSession || navigating || !server.trim()) return
    leaving = ''
    tokenInput = ''
    profileView = null
    accountTarget = ''
    accountOpen = true
    run('Loading account…', async (signal, active) => {
      const url = server.trim()
      const client = session && scope === url ? session : createClient(url, credentials)
      accountTarget = client.address
      let info
      try { info = await client.accountInfo(signal) }
      finally { if (client !== session) client.disconnect() }
      if (!active()) return
      if (client === session) {
        if (!sameIdentity(info.user)) return
        loginRequired = !info.user && info.loginEnabled
      }
      profileView = info
      status = info.user ? 'Account verified' : info.loginEnabled ? 'Guest · sign-in available' : 'Guest'
    })
  }

  function signIn() {
    if (locked || busy || !accountOpen || !accountTarget || !tokenInput) return
    const token = tokenInput
    tokenInput = ''
    if (token.length > 8192 || !/^[!-~]+$/.test(token)) {
      status = 'Enter a single access token without spaces.'
      return
    }
    run('Checking account…', async (signal, active) => {
      const url = server.trim()
      const client = createClient(accountTarget, { token })
      let accepted = false
      try {
        const info = await client.accountInfo(signal)
        if (!active()) return
        if (!info.user) {
          status = 'The server did not confirm an account for this token.'
          return
        }
        const listing = await client.list(0, signal)
        if (!active()) return
        const first = listing.conversations[0]
        const chat = first ? await client.get(first.id, signal) : null
        if (!active()) return
        discardSession()
        accepted = true
        session = client
        scope = url
        accountId = info.user.id
        draftScope = process.getBuiltinModule('node:crypto').randomUUID()
        tokenSession = true
        connected = true
        history = listing.conversations
        more = listing.hasMore
        show(chat, first ? 0 : -1)
        status = 'Signed in · ' + caption(info.user.username || info.user.id) + ' · Read only'
      } catch (error) {
        if (!active()) return
        if (![401, 403, 500].includes(error.status)) throw error
        status = 'Sign-in failed. Check the server, token permissions and existing Chat UI profile.'
      } finally {
        if (!accepted) client.disconnect()
      }
    })
  }

  function leaveAccount() {
    if (busy || !leaving) return
    if (leaving === 'local') {
      discardSession()
      status = 'Disconnected. Local session data cleared.'
      return
    }
    const user = profileView?.user
    if (!user || !profileView.canSignOut || !connected || !session) return
    leaving = ''
    profileView = null
    signingOut = true
    run('Signing out…', async (signal, active) => {
      try {
        await session.signOut(user.id, signal)
        if (!active()) return
        discardSession()
        status = 'Chat UI session cleared. External sign-in may still be active.'
      } catch (error) {
        if (!active()) return
        if (error.reason === 'changed' || error.reason === 'guest' || error.uncertain) {
          discardSession()
          status = error.uncertain ? 'Sign-out unconfirmed. Local data cleared. Check the server session.' :
            'Account changed. Local data cleared.'
          return
        }
        throw error
      } finally {
        if (active()) signingOut = false
      }
    })
  }

  function changeServer(value) {
    if (locked || navigating) return
    if (connected) {
      // Hide the disconnected session immediately. Retain its drafts and
      // client until a different server connects successfully, so retyping
      // the original URL or a failed connection never erases local work.
      remember()
      connected = false
      history = []
      models = []
      modelCheck = null
      unconfirmedDefault = false
      more = false
      page = 0
      title = ''
      filter = ''
      position = -1
      directory = ''
      filename = ''
      huggingChat = null
      savedSettings = null
      install(null)
    }
    server = value
    status = session ? 'Connecting to a different server will clear drafts from this session.'
      : 'Connect to this server to load its conversations.'
  }

  function remember() {
    if (!conversation) return
    const key = draftScope + '/' + conversation.id
    saveComposerDraft(key, { draft, files, paperQuotes: [], dashboardViews: [] })
    selections.set(key, { selected: path[cursor]?.id, leaf: path.at(-1)?.id })
  }
  function forget(id) {
    const key = draftScope + '/' + id
    takeComposerDraft(key)
    selections.delete(key)
    // Do not use show(): it would put the erased composer back in the store.
    if (current === id) install(null)
  }
  function clearDrafts() {
    for (const key of selections.keys()) takeComposerDraft(key)
    selections.clear()
  }
  function install(next, selected, leaf) {
    const chain = next ? messagePath(next, leaf) : []
    if (!next || conversation?.id !== next.id) scrubAnswers()
    liveQuestions = []
    detach()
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
    unconfirmedModel = false
    stale = false
    path = chain
    cursor = index
    edit = null
    editFiles = []
    truncateAt = -1
    offset = 0
    split = 0
    generating = ''
    const restored = next ? takeComposerDraft(draftScope + '/' + next.id) : { draft: '', files: [] }
    draft = restored.draft
    files = restored.files
    void follow(next)
  }
  function show(next, index) {
    remember()
    const selection = next && selections.get(draftScope + '/' + next.id)
    const leaf = next?.messages.find(m => m.id === selection?.leaf)
    install(next, selection?.selected, leaf?.id)
    position = index
    status = subscription ? 'Following reply…' : running(next) ? 'Generation in progress. Refresh to check for the saved reply.'
      : next ? 'Conversation loaded' : 'No conversations yet.'
  }

  // A complete index replaces the paged cursor atomically. The open thread
  // and its composer follow its ID across renames and server reordering.
  function setHistory(rows) {
    historyRows = rows
    history = rows
    page = 0
    more = false
    filter = ''
    position = rows.findIndex(row => row.id === current)
    if (!conversation) return
    if (position < 0) {
      // A moving page boundary can temporarily hide a chat. Its local draft
      // survives unless this client received a deletion acknowledgement.
      remember()
      install(null)
    } else if (conversation.title !== rows[position].title) {
      conversation = { ...conversation, title: rows[position].title }
    }
  }
  function reloadHistory(initial = false) {
    if (!historyOpen || busy || confirmation) return
    messageHits = null
    historyRows = null
    run('Loading history…', async (signal, active) => {
      const rows = await session.history(signal)
      if (!active()) return
      setHistory(rows)
      uncertainDelete = false
      if (initial && position >= 0) historyOffset = Math.floor(position / rowsPerPage) * rowsPerPage
      else historyOffset = historyView.first
      status = initial ? 'History loaded' : 'History refreshed'
    })
  }
  function openHistory() {
    if (navigating || !connected) return
    historyQuery = ''
    historyOffset = 0
    historyOpen = true
    reloadHistory(true)
  }
  function closeHistory() {
    historyOpen = false
    historyRows = null
    historyQuery = ''
    messageHits = null
    if (uncertainDelete) {
      // The database can commit before the server reports an error. Do
      // not allow any stale thread or index to be used after returning.
      remember()
      install(null)
      title = ''
      history = []
      position = -1
      more = false
      page = 0
      status = 'Deletion unconfirmed. Reopen History to check the server.'
      return
    }
    status = conversation ? 'Conversation loaded' : history.length ? 'Choose a conversation from History.' : 'No conversations yet.'
  }
  function filterHistory(value) {
    if (messageHits) status = 'History loaded'
    historyQuery = value
    messageHits = null
    historyOffset = 0
  }
  function findMessages() {
    if (busy || confirmation || !historyRows || !historyQuery.trim()) return
    if (messageHits) return filterHistory(historyQuery)
    scanning = true
    historyOffset = 0
    run('Searching messages…', async (signal, active, renew) => {
      const hits = await searchMessages(session, historyRows, historyQuery, signal, (n, total) => {
        if (!active()) return
        // Apply the timeout to a stalled read, not the entire conversation index.
        renew()
        status = 'Searching messages · ' + n + ' of ' + total
      })
      if (!active()) return
      messageHits = hits
      status = hits.length ? 'Matching messages · ' + hits.length : 'No matching messages'
    })
  }
  function openMatch(hit) {
    if (busy || confirmation || !messageHits?.includes(hit)) return
    const index = historyRows.indexOf(hit.row)
    if (index < 0) return
    run('Opening matching message…', async (signal, active) => {
      let chat
      try { chat = await session.get(hit.row.id, signal) }
      catch (error) {
        if (active() && [401, 403, 404].includes(error.status)) filterHistory(historyQuery)
        throw error
      }
      if (!active()) return
      const at = matchPosition(chat, hit, historyQuery)
      if (at < 0) {
        filterHistory(historyQuery)
        status = 'Message changed. Search again.'
        return
      }
      const check = viewOnly ? null : await checkMissingModel(session, models, chat, signal)
      if (!active()) return
      closeHistory()
      remember()
      install(chat, hit.messageId, hit.messageId)
      position = index
      title = ''
      modelCheck = check
      const before = transcript(path.slice(0, cursor), toolDetails, null)
      const contentStart = (before ? before.length + 2 : 0) + (hit.from === 'user' ? 'You\n' : 'Assistant\n').length
      split = matchSplit(text, contentStart + at)
      offset = last - Math.ceil(split / chunkSize)
      status = 'Message found'
    })
  }
  function openRow(row) {
    if (messageHits) return openMatch(row)
    if (busy || confirmation || !historyRows?.includes(row)) return
    const index = historyRows.indexOf(row)
    run('Loading conversation…', async (signal, active) => {
      const chat = await readConversation(row.id, signal, active)
      if (!active()) return
      closeHistory()
      title = ''
      show(chat, index)
    })
  }
  function askDelete(row) {
    if (busy || confirmation || messageHits || viewOnly || !historyRows?.includes(row) || row.shared) return
    confirmation = { kind: 'one', row, server: scope }
    status = 'Only the conversation with this ID will be removed.'
  }
  function askDeleteAll() {
    if (busy || confirmation || messageHits || viewOnly || !historyRows?.length) return
    confirmation = { kind: 'all', server: scope }
    status = 'This applies to every conversation in the connected account or guest session.'
  }
  function keepHistory() {
    confirmation = null
    status = 'Deletion cancelled'
  }
  function confirmDelete() {
    const target = confirmation
    const rows = historyRows
    if (busy || viewOnly || !target || !rows || target.server !== scope) return
    const all = target.kind === 'all'
    if (!all && !rows.includes(target.row)) return
    // Disarm before dispatch. A timeout or failed response might follow
    // a committed delete. Require a fresh index and a new confirmation.
    confirmation = null
    historyRows = null
    deleting = true
    uncertainDelete = true
    run(all ? 'Deleting all conversations…' : 'Deleting conversation…', async (signal, active) => {
      if (all) {
        const count = await session.deleteAll(signal)
        if (!active()) return
        clearDrafts()
        install(null)
        setHistory([])
        historyQuery = ''
        title = ''
        status = 'Deleted ' + count + (count === 1 ? ' conversation' : ' conversations')
      } else {
        const id = target.row.id
        await session.deleteConversation(id, signal)
        if (!active()) return
        if (current === id) title = ''
        forget(id)
        setHistory(rows.filter(row => row.id !== id))
        status = 'Conversation deleted'
      }
      uncertainDelete = false
      historyOffset = historyView.first
    })
  }

  function connect() {
    const url = server.trim()
    if (!url) return
    run('Loading conversations…', async (signal, active) => {
      const client = session && url === scope ? session : createClient(url, credentials)
      const listing = await client.list(0, signal)
      if (!active()) return
      const access = await client.sessionAccess(signal)
      if (!active() || (client === session && !sameIdentity(access.user))) return
      const limited = access.loginRequired || tokenSession
      const first = listing.conversations[0]
      const chat = first ? await client.get(first.id, signal) : null
      if (!active()) return
      let available = []
      let profile = null
      if (!limited) {
        try { available = await client.models(signal) }
        catch { /* Existing conversations still work without the model catalog. */ }
        if (!active()) return
        try { profile = await client.settings(signal) }
        catch { /* Older servers may not expose a complete settings document. */ }
      }
      if (!active()) return
      const check = limited ? null : await checkMissingModel(client, available, chat, signal)
      if (!active()) return
      if (client === session) remember()
      else { session?.disconnect(); clearDrafts() }
      accountId = access.user?.id ?? null
      loginRequired = access.loginRequired
      conversation = null
      if (client !== session) draftScope = process.getBuiltinModule('node:crypto').randomUUID()
      scope = url
      session = client
      uncertainDelete = false
      history = listing.conversations
      more = listing.hasMore
      page = 0
      savedSettings = profile
      model = profile ? available.findIndex(m => m.id === profile.activeModel) : 0
      modelCheck = check
      unconfirmedDefault = false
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
      const chat = first ? await readConversation(first.id, signal, active) : null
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

  function move(direction, refresh = false) {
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
      const chat = await readConversation(list[index].id, signal, active)
      if (!active()) return
      // Only a user-requested readback may reopen a still-pending prompt.
      // A failed continuation can be claimed through a fresh 409 receipt.
      if (refresh) acknowledged = unconfirmed = []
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
    split = 0
    generating = ''
  }

  function start(id) {
    if (navigating || viewOnly || unconfirmedDefault || !models.some(m => m.id === id)) return
    run('Creating conversation…', async (signal, active) => {
      const created = await session.create(id, signal, savedSettings)
      if (!active()) return
      // A failed list refresh cannot undo an acknowledged creation.
      let first
      try { first = await session.list(0, signal) } catch {}
      if (!active()) return
      const check = await checkMissingModel(session, models, created, signal)
      if (!active()) return
      if (modelsOpen) closeModels()
      modelCheck = check
      filter = ''
      title = ''
      page = 0
      more = first?.hasMore ?? false
      history = first?.conversations ?? []
      const index = history.findIndex(item => item.id === created.id)
      if (index < 0) history = [created, ...history]
      show(created, Math.max(0, index))
      status = created.model !== id ? 'Server created the conversation with ' + caption(created.model)
        : first ? 'Conversation created' : 'Conversation created. Open History to refresh the list.'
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
      const current = currentModel()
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
      const file = snapshot(local, currentModel())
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
    if ((!retryAssistant && !inputs.trim()) || !conversation || readOnly || blockedModel || busy || generating || waiting) return
    const retry = retryAssistant || editing
    if (!retryAssistant && !fitsModel(attachments, currentModel())) {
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
      split = 0
      const generationId = process.getBuiltinModule('node:crypto').randomUUID()
      generation = { id, generationId, seenContentLength: 0, questionLimit: Date.now() + 3600000 }
      const payload = { inputs, id: parent, generationId, is_retry: retry, files: retryAssistant ? [] : uploadOrder,
        servers: selectedTools }
      const collect = toolEvents()
      // Coalesce token bursts for smooth mode. Stop reports only the UTF-16
      // units actually presented to the user, even with a pending frame.
      let frame
      function renderStream() {
        frame = undefined
        if (!active() || generation?.generationId !== generationId) return
        generation.seenContentLength = tokens.length
        generating = prefix + tokens
      }
      let recovered
      const result = await session.send(id, payload, update => {
        if (!active()) return
        liveUpdate(update)
        if (update.type === 'tool') {
          liveTools = collect(update) ?? liveTools
          return
        }
        if (update.type === 'stream') tokens += update.token
        else if (update.type === 'finalAnswer') tokens = update.text
        else return
        if (savedSettings?.streamingMode === 'smooth' && update.type === 'stream') {
          if (!frame) frame = setTimeout(renderStream, 24)
        } else {
          clearTimeout(frame)
          renderStream()
        }
      }, signal).finally(() => clearTimeout(frame)).catch(async error => {
        if (error.code !== 'CHAT_DISCONNECTED' || !active()) throw error
        status = 'Reconnecting to this reply…'
        recovered = await recoverPost(session, id, generationId, reconnectBackoffMs, signal)
      })
      if (!active()) return
      generation = null
      if (result) generating = prefix + result.text
      if (!retry) { draft = ''; files = [] }
      edit = null
      // The server owns message IDs. Refresh before allowing another turn.
      const saved = recovered ?? await session.get(id, signal)
      if (!active()) return
      const savedDraft = draft
      const savedFiles = files
      install(saved)
      draft = savedDraft
      files = savedFiles
      status = subscription ? 'Following reply…' : replyStatus(saved, generationId, result)
    })
  }
</script>

<div class="workspace">
  <Question question={selectedQuestion} sending={!!answering} notes={questionNote}
    submit={submitAnswer} close={clearQuestion} {addShortcut} />
  <div class="workspace" hidden={!!selectedQuestion || accountOpen || settingsOpen || filesOpen || historyOpen || modelsOpen || shareOpen}>
  <section class="toolbar">
    <input aria-label="Chat UI server" value={server} disabled={locked || navigating}
      oninput={e => changeServer(e.target.value)} />
    <button class="compact" onclick={openAccount} disabled={navigating || !server.trim() || testSession}>Account</button>
    <button class="compact" onclick={connect} disabled={navigating || !server.trim()}>Connect</button>
    <button class="compact" onclick={cancel} disabled={(!busy && !canStop) || choosing}>{canStop ? 'Stop' : 'Cancel'}</button>
  </section>
  <p class="hint" hidden={!!currentQuestion}>{status}</p>
  <section hidden={!currentQuestion}>
    <p>{'Input requested · ' + caption(currentQuestion?.server || 'Assistant') + '   /   ' + openQuestions.length}</p>
    <button class="compact" hidden={openQuestions.length < 2} disabled={!!answering}
      onclick={() => questionIndex = (questionIndex + 1) % openQuestions.length}>Next request</button>
    <button disabled={!!answering || !!pendingResume || (busy && !generation)} onclick={ask}>View request</button>
  </section>
  <section>
    <button class="compact" onclick={() => move(-1)} disabled={navigating || (page === 0 && position <= 0)}>Newer chat</button>
    <button class="compact" onclick={() => move(1)} disabled={navigating || (!more && position + 1 >= history.length)}>Older chat</button>
    <button class="compact" onclick={() => move(0, true)} disabled={navigating || !conversation}>Refresh</button>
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
    <button class="compact" onclick={branchAction} disabled={busy || !conversation || readOnly || !canBranch || ((blockedModel || waiting || !!generating) && !editing)}>
      {editing ? 'Cancel edit' : message.from === 'assistant' ? 'Retry reply' : 'Edit turn'}
    </button>
  </section>
  <section>
    <p class="heading">{caption(conversation?.title) || (conversation ? 'New conversation' : 'Chat UI')}</p>
    <button class="compact" onclick={reloadModels} disabled={!connected || navigating}>Models</button>
    <button class="compact" onclick={openHistory} disabled={!connected || navigating}>History</button>
    <button class="compact" onclick={openFiles} disabled={!connected || busy}>Files</button>
    <button class="compact" onclick={() => sharePanel(true)} disabled={!connected || navigating}>Share</button>
  </section>
  <p class="hint">{(modelHint ? modelHint + '   ' : '') + (attachments.length ?
    'To send (' + attachments.length + ') · ' + uploadOrder.map(f => f.name).join(' · ')
    : modelHint ? '' : caption(conversation?.model) || 'Connect to a Chat UI deployment to load your conversations.')}</p>
  <section>
    <button class="compact" onclick={discoverTools} disabled={navigating || readOnly || blockedModel || !conversation}>
      {tools.length ? 'Reload tools' : 'Load tools'}
    </button>
    <button class="compact" onclick={cycleTool} disabled={busy || tools.length < 2}>Next server</button>
    <p class="hint">{tool ? (toolIndex + 1) + ' / ' + tools.length + ' · ' + tool.name + ' · ' + selectedTools.length + ' enabled' : 'Tool servers off'}</p>
    <button class="compact" onclick={toggleTool} disabled={busy || !tool || readOnly}>
      {selectedTools.includes(tool) ? 'Disable tool' : 'Enable tool'}
    </button>
    <button class="compact" onclick={() => { toolDetails = !toolDetails; if (split) { split = 0; offset = 0 } }} disabled={!conversation}>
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
    <button onclick={() => send()} disabled={busy || waiting || blockedModel || !conversation || readOnly || !!generating || !(edit ?? draft).trim()}>{editing ? 'Send as branch' : 'Send message'}</button>
    <button class="compact" onclick={() => model = (model + 1) % models.length}
      disabled={busy || viewOnly || unconfirmedDefault || !models.length || (models.length === 1 && !!chosen)}>Next model</button>
    <button class="compact" onclick={() => start(chosen)} disabled={navigating || viewOnly || unconfirmedDefault || !chosen}>New chat</button>
    <p class="hint">{viewOnly ? accessHint : unconfirmedDefault ? 'Reload models to check the default' :
      (caption(chosen) || 'No model selected')}</p>
    <button class="compact" onclick={preferences} disabled={!connected || navigating || viewOnly}>Settings</button>
  </section>
  </div>
  <div class="workspace" hidden={!accountOpen}>
    <section class="toolbar">
      <p class="heading">Account</p>
      <button disabled={busy || !!leaving} onclick={openAccount}>Reload account</button>
      <button disabled={!!leaving || signingOut} onclick={busy ? cancel : closeAccount}>{busy ? 'Cancel' : 'Back to chat'}</button>
    </section>
    <p class="hint">{status}</p>
    <p>{caption(accountTarget) || 'Check the server address.'}</p>
    <div hidden={!!leaving}>
      <p class="heading">{caption(profileView?.appName) || 'Chat UI'}</p>
      <p>{profileView ? caption(profileView.description) : 'Check the address before connecting.'}</p>
      <p class="hint">{caption(profileView?.caveat)}</p>
      <p>{profileView?.user ? caption(profileView.user.username || profileView.user.id) +
        (profileView.isAdmin ? '   ·   Administrator' : '   ·   Member') : profileView ? 'Guest' : 'Account unavailable'}</p>
      <p class="hint">{caption(profileView?.user?.email)}</p>
      <p>{profileView?.user?.outOfCredits ? 'Out of credits' : tokenSession ? 'Token access   ·   Read only' :
        profileView?.loginEnabled ? 'Browser login uses a separate session.' : 'Session access'}</p>
      <p class="hint">{caption(profileView?.loginUrl)}</p>
      <section>
        <button disabled={busy || !connected || !profileView?.canSignOut} onclick={() => leaving = 'server'}>Sign out</button>
        <button disabled={busy || (!connected && !locked)} onclick={() => leaving = 'local'}>Disconnect</button>
        <p class="hint">Disconnect clears this device only.</p>
      </section>
      <div hidden={locked}>
        <p class="heading">Access token</p>
        <p>Use a trusted server. It receives a write-capable token. This app only reads your chats.</p>
        <p class="hint">Signing in replaces local drafts and attachments. The token stays in memory until disconnect.</p>
        <section>
          <input type="password" aria-label="Access token" value={tokenInput} disabled={busy || !accountTarget}
            oninput={e => tokenInput = e.target.value} />
          <button disabled={busy || !accountTarget || !tokenInput} onclick={signIn}>Sign in</button>
        </section>
      </div>
    </div>
    <div hidden={!leaving}>
      <p class="heading">{leaving === 'server' ? 'Sign out on this server?' : 'Disconnect from this server?'}</p>
      <p>{caption(profileView?.user?.username || profileView?.user?.id || 'Current session')}</p>
      <p>Unsaved drafts, selected files and local history will be cleared. Server conversations stay saved.</p>
      <section>
        <button onclick={() => leaving = ''}>Keep session</button>
        <button onclick={leaveAccount}>{leaving === 'server' ? 'Sign out now' : 'Disconnect now'}</button>
      </section>
    </div>
  </div>
  <div class="workspace" hidden={!modelsOpen}>
    <section class="toolbar">
      <p class="heading">Model directory</p>
      <button disabled={busy || !!replacement} onclick={reloadModels}>Reload models</button>
      <button disabled={busy || !detail || !!replacement} onclick={modelList}>Back to list</button>
      <button disabled={!!replacement} onclick={busy ? cancel : closeModels}>{busy ? 'Cancel' : 'Back to chat'}</button>
    </section>
    <p class="hint">{status}</p>
    <div hidden={!!detail}>
      <section>
        <p>Search models by name or ID</p>
        <input aria-label="Search models" value={modelQuery} disabled={busy}
          oninput={e => { modelQuery = e.target.value; modelOffset = 0 }} />
      </section>
      <section>
        <p>{modelView.summary}</p>
        <button disabled={busy || !modelView.first}
          onclick={() => modelOffset = modelView.first - cardsPerPage}>Previous page</button>
        <button disabled={busy || modelView.first >= modelView.last}
          onclick={() => modelOffset = modelView.first + cardsPerPage}>Next page</button>
      </section>
      <ModelCard item={modelView.items[0]} number="1" {chosen} {busy} current={conversation?.model} settings={savedSettings} inspect={inspectModel} />
      <ModelCard item={modelView.items[1]} number="2" {chosen} {busy} current={conversation?.model} settings={savedSettings} inspect={inspectModel} />
      <ModelCard item={modelView.items[2]} number="3" {chosen} {busy} current={conversation?.model} settings={savedSettings} inspect={inspectModel} />
      <ModelCard item={modelView.items[3]} number="4" {chosen} {busy} current={conversation?.model} settings={savedSettings} inspect={inspectModel} />
      <p class="hint">{viewOnly ? accessHint : modelHint ||
        'Open a model to check its providers, start a chat or save a new default.'}</p>
    </div>
    <div class="workspace" hidden={!detail || !!replacement}>
      <p class="heading">{modelName(detail)}</p>
      <p>{caption(detail?.id)}</p>
      <p class="hint">{capabilities(detail, savedSettings)}</p>
      <p class="hint">{providerLabel(detail, savedSettings) +
        (detail && detail.id === savedSettings?.activeModel ? '    Profile default' : '')}</p>
      <section>
        <button disabled={busy || viewOnly || !detail} onclick={chooseModel}>Choose model</button>
        <button disabled={busy || viewOnly || unconfirmedDefault || !detail} onclick={() => start(detail.id)}>Start chat</button>
        <button disabled={!canReplace} onclick={askReplacement}>Replace model</button>
      </section>
      <p class="hint">{viewOnly ? accessHint :
        'Choose model saves your profile default. Start chat uses this model for one new conversation.'}</p>
      <p class="hint">{modelHint || 'Replacement is available only when the current conversation model is unavailable.'}</p>
      <textarea readonly aria-label="Model details" value={modelDescription(detail, savedSettings)}></textarea>
    </div>
    <div hidden={!replacement}>
      <p class="heading">Replace this conversation’s model?</p>
      <p>{historyTitle(replacement?.chat) + '   ·   ' + (replacement?.chat.id ?? '')}</p>
      <p>{'Current model · ' + caption(replacement?.chat.model)}</p>
      <p>{'Replacement · ' + caption(replacement?.model)}</p>
      <p class="hint">Earlier replies keep their original model. Future messages will use the replacement.</p>
      <section>
        <button onclick={keepModel}>Keep model</button>
        <button disabled={!canReplace} onclick={replaceModel}>Confirm change</button>
      </section>
    </div>
  </div>
  <div class="workspace" hidden={!shareOpen}>
    <section class="toolbar">
      <p class="heading">Share conversations</p>
      <button class="compact" onclick={() => stop('Cancelled')} disabled={!busy}>Cancel</button>
      <button onclick={() => sharePanel(false)} disabled={busy}>Back to chat</button>
    </section>
    <p class="hint">{status}</p>
    <div hidden={sharePhase !== ''}>
      <p class="heading">{caption(conversation?.title) || 'No conversation selected'}</p>
      <section>
        <button onclick={askShare} disabled={!canShare}>Share chat</button>
        <p class="hint">{viewOnly ? accessHint : canShare ? 'You can review what will be shared first.' : 'Select a finished, editable conversation to share.'}</p>
      </section>
      <p class="heading">Open a shared conversation</p>
      <p class="hint">Enter a link or a seven-character ID from the connected server.</p>
      <section>
        <input aria-label="Open link" value={shareInput} disabled={busy} oninput={e => shareInput = e.target.value} />
        <button onclick={previewLink} disabled={busy || !shareInput.trim()}>Preview link</button>
      </section>
    </div>
    <div hidden={sharePhase !== 'confirm'}>
      <p class="heading">Create a public link to this entire conversation?</p>
      <p>{caption(conversation?.title)}</p>
      <p>{(conversation?.messages.length ?? 0) + ' messages across all branches · ' + caption(server)}</p>
      <p>Anyone with the link can read every branch and import a copy.</p>
      <p>The server includes attached files, tool activity and the system prompt.</p>
      <p>Saved reasoning, dashboard views and quotations can also be included.</p>
      <p>The selected branch opens first. Unsent drafts stay on this device.</p>
      <p class="hint">This server can reuse earlier snapshots. Closing this panel does not revoke a link.</p>
      <section>
        <button onclick={() => sharePanel(true)} disabled={busy}>Keep private</button>
        <button onclick={createLink} disabled={!canShare}>Create link</button>
      </section>
    </div>
    <div hidden={sharePhase !== 'unknown'}>
      <p class="heading">The server may have created a public link.</p>
      <p>Check with the server before sharing this chat again.</p>
      <p>Returning to the chat does not revoke a link.</p>
    </div>
    <div class="workspace" hidden={sharePhase !== 'link'}>
      <p class="heading">{caption(conversation?.title)}</p>
      <p>Anyone with this link can read the entire shared conversation.</p>
      <p class="hint">Select the link with Ctrl+A and copy it with Ctrl+C.</p>
      <textarea readonly aria-label="Share link" value={publicLink}></textarea>
      <button onclick={() => sharePanel(true)}>Open another</button>
    </div>
    <div class="workspace" hidden={sharePhase !== 'preview'}>
      <p class="heading">{caption(shared?.chat.title)}</p>
      <p class="hint">Read-only snapshot · Import adds a copy to your history or opens an existing copy.</p>
      <textarea readonly aria-label="Shared conversation" value={chunk(publicText, publicPage)}></textarea>
      <section>
        <button class="compact" onclick={() => publicPage--} disabled={!publicPage}>Earlier text</button>
        <button class="compact" onclick={() => publicPage++} disabled={publicPage >= publicLast}>Later text</button>
        <button class="compact" onclick={() => publicCursor--} disabled={busy || !publicCursor}>Prior turn</button>
        <button class="compact" onclick={() => publicCursor++} disabled={busy || publicCursor + 1 >= publicPath.length}>Later turn</button>
        <p>{publicPath.length ? 'Turn ' + (publicCursor + 1) + ' of ' + publicPath.length : 'No turns'}</p>
      </section>
      <Alternatives message={publicTurn} alternatives={publicSiblings} loading={busy} onshowAlternateMsg={e => publicBranch(e.id)} />
      <section>
        <button onclick={importLink} disabled={busy || viewOnly}>Import chat</button>
        <button onclick={() => sharePanel(true)} disabled={busy}>Open another</button>
        <p class="hint">{viewOnly ? accessHint : caption(shared?.chat.model)}</p>
      </section>
    </div>
  </div>
  <div class="workspace" hidden={!historyOpen}>
    <section class="toolbar">
      <p class="heading">Conversation history</p>
      <button disabled={busy || !!confirmation} onclick={() => reloadHistory()}>Refresh history</button>
      <button disabled={busy || !!confirmation || !!messageHits || viewOnly || !historyRows?.length} onclick={askDeleteAll}>Delete all</button>
      <button disabled={!!confirmation} onclick={busy ? cancel : closeHistory}>{busy ? 'Cancel' : 'Back to chat'}</button>
    </section>
    <p class="hint">{status}</p>
    <div hidden={!!confirmation}>
      <section>
        <section>
          <p>{messageHits ? 'Message results' : 'Search history by title'}</p>
          <button disabled={busy || !historyRows?.length || !historyQuery.trim()} onclick={findMessages}>
            {messageHits ? 'Show titles' : 'Search messages'}
          </button>
        </section>
        <input aria-label="Search history" value={historyQuery} disabled={busy || !historyRows}
          oninput={e => filterHistory(e.target.value)} />
      </section>
      <section>
        <p>{historyRows ? historyView.summary : busy ? 'Waiting for the server…' : 'Refresh history to continue.'}</p>
        <button disabled={busy || !historyView.first}
          onclick={() => historyOffset = historyView.first - rowsPerPage}>Previous page</button>
        <button disabled={busy || historyView.first >= historyView.last}
          onclick={() => historyOffset = historyView.first + rowsPerPage}>Next page</button>
      </section>
      <HistoryRow item={historyView.items[0]} number="1" {current} {busy} messages={!!messageHits} readOnly={viewOnly} open={openRow} remove={askDelete} />
      <HistoryRow item={historyView.items[1]} number="2" {current} {busy} messages={!!messageHits} readOnly={viewOnly} open={openRow} remove={askDelete} />
      <HistoryRow item={historyView.items[2]} number="3" {current} {busy} messages={!!messageHits} readOnly={viewOnly} open={openRow} remove={askDelete} />
      <HistoryRow item={historyView.items[3]} number="4" {current} {busy} messages={!!messageHits} readOnly={viewOnly} open={openRow} remove={askDelete} />
      <HistoryRow item={historyView.items[4]} number="5" {current} {busy} messages={!!messageHits} readOnly={viewOnly} open={openRow} remove={askDelete} />
      <HistoryRow item={historyView.items[5]} number="6" {current} {busy} messages={!!messageHits} readOnly={viewOnly} open={openRow} remove={askDelete} />
      <p class="hint">{messageHits ? 'Open a message to see its branch. Editing the search text returns to title filtering.' :
        (viewOnly ? accessHint + '. ' : 'Delete all covers the entire history. ') +
        'Message search reads every chat. Your query stays on this device.'}</p>
    </div>
    <div hidden={!confirmation}>
      <p class="heading">{confirmation?.kind === 'all' ? 'Delete all conversations?' : 'Delete this conversation?'}</p>
      <p>{confirmation?.kind === 'all' ? 'Every chat on every page, including chats outside the current search.' :
        historyTitle(confirmation?.row)}</p>
      <p class="hint">{confirmation?.kind === 'all' ? 'Includes managed conversations and chats added since the last refresh.' :
        historyDetail(confirmation?.row)}</p>
      <p>{'Server · ' + caption(confirmation?.server)}</p>
      <p class="hint">This permanently removes messages, stored files and local drafts. This cannot be undone.</p>
      <section>
        <button onclick={keepHistory}>{confirmation?.kind === 'all' ? 'Keep all' : 'Keep chat'}</button>
        <button onclick={confirmDelete}>{confirmation?.kind === 'all' ? 'Confirm all' : 'Delete chat'}</button>
      </section>
    </div>
  </div>
  <div class="workspace" hidden={!media}>
    <section class="toolbar">
      <p class="heading">{caption(media?.name)}</p>
      <button onclick={closePreview}>Close preview</button>
    </section>
    <p class="hint">{status + '   ·   ' + caption(media?.mime) + '   ·   ' + (media?.size || 0) + ' bytes' +
      (frame ? '   ·   ' + media.width + ' × ' + media.height : '')}</p>
    <textarea readonly hidden={media?.kind !== 'text'} aria-label="Attachment contents"
      value={chunk(media?.text || '', mediaPage)}></textarea>
    <section hidden={media?.kind !== 'text'}>
      <p>Page {mediaPage + 1} of {mediaPages}</p>
      <button disabled={mediaPage === 0} onclick={() => mediaPage = mediaPage - 1}>Previous page</button>
      <button disabled={mediaPage + 1 >= mediaPages} onclick={() => mediaPage = mediaPage + 1}>Next page</button>
    </section>
    <img hidden={!frame} src={frame?.src} alt={caption(media?.name)} fit="contain" />
    <section hidden={!frame}>
      <p>{zoom + '×   ·   ' + (zoom === 1 ? 'Fit to window' : 'Column ' + (panX + 1) + ', row ' + (panY + 1))}</p>
      <button class="compact" disabled={busy || zoom === 1} onclick={() => scaleTo(1)}>Fit image</button>
      <button class="compact" disabled={busy || zoom === 1} onclick={() => scaleTo(zoom - 1)}>Zoom out</button>
      <button class="compact" disabled={busy || zoom === 5} onclick={() => scaleTo(zoom + 1)}>Zoom in</button>
    </section>
    <section hidden={!frame}>
      <p class="hint">Pan the enlarged image</p>
      <button class="compact" disabled={busy || panX <= 0} onclick={() => reposition(zoom, panX - 1, panY)}>Left</button>
      <button class="compact" disabled={busy || panX >= panLimit} onclick={() => reposition(zoom, panX + 1, panY)}>Right</button>
      <button class="compact" disabled={busy || panY <= 0} onclick={() => reposition(zoom, panX, panY - 1)}>Up</button>
      <button class="compact" disabled={busy || panY >= panLimit} onclick={() => reposition(zoom, panX, panY + 1)}>Down</button>
    </section>
  </div>
  <div class="workspace" hidden={!filesOpen || !!media}>
    <section class="toolbar">
      <p class="heading">Files and exports</p>
      <button onclick={closeFiles} disabled={busy}>Back to chat</button>
    </section>
    <p class="hint">{status}</p>
    <p class="heading">{caption(conversation?.title) || 'Account'}</p>
    <p class="hint">Browse the conversation trace, attachments on the active branch and the account archive.</p>
    <section>
      <p>{(selectedFile + 1) + ' of ' + downloads.length + '   ·   ' + (download?.label ?? '')}</p>
      <button class="compact" disabled={busy || downloads.length < 2}
        onclick={() => selectFile((selectedFile + downloads.length - 1) % downloads.length)}>Previous file</button>
      <button class="compact" disabled={busy || downloads.length < 2}
        onclick={() => selectFile((selectedFile + 1) % downloads.length)}>Next file</button>
    </section>
    <p class="hint">{download?.detail || ''}</p>
    <p>Destination folder</p>
    <section>
      <input aria-label="Destination folder" disabled={busy} value={directory} oninput={e => directory = e.target.value} />
      <button onclick={browse} disabled={busy}>Choose folder</button>
    </section>
    <p>File name</p>
    <section>
      <input aria-label="File name" disabled={busy} value={filename} oninput={e => filename = e.target.value} />
      <button onclick={fileAction === 'save' ? () => stop('Download cancelled') : saveFile}
        disabled={choosing || !directory || !filename || (busy && fileAction !== 'save')}>
        {fileAction === 'save' ? 'Cancel' : 'Save file'}
      </button>
    </section>
    <section hidden={download?.kind !== 'file'}>
      <button disabled={choosing || (busy && fileAction !== 'preview')}
        onclick={fileAction === 'preview' ? () => stop('Preview cancelled') : previewFile}>
        {fileAction === 'preview' ? 'Cancel preview' : 'Preview file'}
      </button>
      <button hidden={download?.draft === undefined} disabled={busy} onclick={removeDraftFile}>Remove draft file</button>
      <p class="hint">{download?.draft !== undefined ? 'Draft and saved files are separate.' : 'Only the active branch is shown.'}</p>
    </section>
    <p class="hint">Files can include sensitive conversations and tool data. Use a private folder.</p>
    <p class="hint">Existing files are never replaced. Only save content from a trusted deployment.</p>
  </div>
  <div class="workspace" hidden={!settingsOpen}>
    <section class="toolbar">
      <p class="heading">Settings</p>
      <p>{account}</p>
      <button onclick={preferences} disabled={busy}>Reload settings</button>
      <button onclick={busy ? cancel : discardSettings}>{busy ? 'Cancel' : 'Discard'}</button>
      <button onclick={saveSettings} disabled={busy || !form}>Save settings</button>
    </section>
    <p class="hint">{status}</p>
    <p class="heading">New conversations</p>
    <section>
      <p>{caption(target) || 'No available models'}</p>
      <button class="compact" onclick={nextModel} disabled={busy || models.length < 2}>Next model</button>
      <button onclick={() => override('customPromptsEnabled', !promptEnabled)} disabled={busy || !target}>
        {promptEnabled ? 'Disable prompt' : 'Use prompt'}
      </button>
      <button onclick={() => { override('customPrompts', null); override('customPromptsEnabled', null) }}
        disabled={busy || !target}>Reset prompt</button>
    </section>
    <p class="hint">{promptTooLong ? 'Prompt exceeds the editor limit. It will be preserved unless you reset it.' :
      'Custom system prompt · Reset restores the model default. Disabling sends an empty prompt.'}</p>
    <textarea aria-label="Custom prompt" value={promptTooLong ? '' : option('customPrompts') ?? ''} disabled={busy || !target || promptTooLong}
      oninput={e => {
        if (option('customPromptsEnabled') === undefined && !promptEnabled) override('customPromptsEnabled', false)
        override('customPrompts', e.target.value)
      }}></textarea>
    <p class="heading">Model capabilities</p>
    <section>
      <button disabled={busy || !target || huggingChat !== false} onclick={() => nextOption('toolsOverrides')}>
        {'Tools · ' + label('toolsOverrides')}
      </button>
      <button disabled={busy || !target || huggingChat !== false} onclick={() => nextOption('multimodalOverrides')}>
        {'Images · ' + label('multimodalOverrides')}
      </button>
      <button disabled={busy || !target || huggingChat !== false} onclick={() => nextOption('reasoningOverrides')}>
        {'Reasoning · ' + label('reasoningOverrides')}
      </button>
      <button disabled={busy || !target || !(option('reasoningOverrides') ?? selectedModel?.supportsReasoning)}
        onclick={() => nextOption('reasoningEffortOverrides', [undefined, 'low', 'medium', 'high'])}>
        {'Effort · ' + (option('reasoningEffortOverrides') || 'Default')}
      </button>
      <button disabled={busy || !target} onclick={() => nextOption('artifactsOverrides')}>
        {'Artifacts · ' + label('artifactsOverrides')}
      </button>
    </section>
    <section>
      <button disabled={busy || !providers.length} onclick={() => nextOption('providerOverrides', [undefined, ...providers])}>
        Next provider
      </button>
      <p class="hint">{providers.length ? 'Inference provider · ' + caption(option('providerOverrides') || 'Default')
        : 'This deployment manages provider selection.'}</p>
    </section>
    <p class="heading">Profile preferences</p>
    <section>
      <button disabled={busy} onclick={() => field('streamingMode', form.streamingMode === 'raw' ? 'smooth' : 'raw')}>
        {form?.streamingMode === 'raw' ? 'Stream · Raw' : 'Stream · Smooth'}
      </button>
      <button disabled={busy} onclick={() => field('directPaste', !form.directPaste)}>
        {form?.directPaste ? 'Direct paste · On' : 'Direct paste · Off'}
      </button>
      <button disabled={busy} onclick={() => field('hapticsEnabled', !form.hapticsEnabled)}>
        {form?.hapticsEnabled ? 'Haptics · On' : 'Haptics · Off'}
      </button>
      <button disabled={busy || !target} onclick={() => nextOption('hidePromptExamples')}>
        {'Hide tips · ' + label('hidePromptExamples')}
      </button>
    </section>
    <p class="hint">Haptics, direct paste, examples and artifacts are saved for use in compatible front ends.</p>
    <section>
      <p>Share conversations with model authors</p>
      <button disabled={busy} onclick={() => field('shareConversationsWithModelAuthors', !form.shareConversationsWithModelAuthors)}>
        {form?.shareConversationsWithModelAuthors ? 'Sharing on' : 'Sharing off'}
      </button>
    </section>
  </div>
</div>
