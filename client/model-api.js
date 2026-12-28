// huggingface/chat-ui d5bc26d: src/lib/server/api/utils/{serializeModel,resolveModel}.ts
// and src/routes/api/v2/{models,conversations}. Use the existing session transport
// for every read and write. Neither provider endpoints nor model URLs are fetched.
const endpoint = '/api/v2/models'
const texts = ['name', 'displayName', 'description', 'logoUrl', 'websiteUrl', 'modelUrl',
  'datasetName', 'datasetUrl', 'preprompt', 'defaultProvider']
const flags = ['multimodal', 'supportsTools', 'supportsReasoning', 'supportsArtifacts',
  'unlisted', 'hasInferenceAPI', 'isRouter']
const numbers = ['temperature', 'truncate', 'max_tokens', 'top_p', 'top_k', 'frequency_penalty', 'presence_penalty']

function reject(message = 'Invalid Chat UI model response.') {
  const error = new Error(message)
  error.code = 'CHAT_MODEL'
  throw error
}
function text(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0')) reject()
  return value
}
function identifier(id) {
  if (!text(id) || id.trim() !== id || /[\\\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(id)) {
    reject('Invalid model ID.')
  }
  return id
}
function route(id) {
  const parts = identifier(id).split('/')
  if (parts.length > 2 || parts.some(s => !s || s === '.' || s === '..')) reject('Invalid model ID.')
  return endpoint + '/' + parts.map(s => encodeURIComponent(s)).join('/')
}
function list(value) {
  if (!Array.isArray(value)) reject()
  return value
}
function project(data, detail = false) {
  const item = { id: identifier(data?.id) }
  for (const key of texts) if (data[key] != null) item[key] = text(data[key])
  for (const key of flags) {
    if (data[key] == null) continue
    if (typeof data[key] !== 'boolean') reject()
    item[key] = data[key]
  }
  if (data.multimodalAcceptedMimetypes != null) {
    item.multimodalAcceptedMimetypes = list(data.multimodalAcceptedMimetypes).map(text)
  }
  if (data.promptExamples != null) {
    item.promptExamples = list(data.promptExamples).map(example =>
      ({ title: text(example?.title), prompt: text(example?.prompt) }))
  }
  if (!detail) return item
  // The server also accepts capability-only rows without a public name.
  item.providers = list(data.providers ?? []).flatMap(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) reject()
    return row.provider == null ? [] : [{ provider: identifier(row.provider) }]
  })
  const params = data.parameters
  if (params != null) {
    if (typeof params !== 'object' || Array.isArray(params)) reject()
    item.parameters = {}
    for (const key of numbers) {
      if (params[key] == null) continue
      if (!Number.isFinite(params[key])) reject()
      item.parameters[key] = params[key]
    }
    for (const key of ['stop', 'stop_sequences']) {
      if (params[key] != null) item.parameters[key] = list(params[key]).map(text)
    }
  }
  return item
}

// Match isTurnEnded in generationState.ts. Older servers also emitted
// "finished" when parking a turn that could still resume.
export function turnEnded(chat) {
  if (!Array.isArray(chat?.messages)) return false
  const last = chat.messages.findLast(message => message.from === 'assistant')
  const updates = Array.isArray(last?.updates) ? last.updates : []
  const state = chat.turnState?.status ?? updates.findLast(update => update?.type === 'turnState')?.state
  if (state) return state === 'done' || state === 'failed'
  if (!last || last.interrupted === true) return true
  const final = updates.findLast(update => update?.type === 'finalAnswer' ||
    (update?.type === 'status' && ['started', 'error'].includes(update.status)))
  return final?.type === 'finalAnswer' || final?.status === 'error'
}

function editable(chat) {
  if (chat.shared || chat.managedBy || chat.slackThreadUrl || chat.automationRepoUrl || chat.mlAssistant) {
    reject('This conversation is read-only.')
  }
  if (!turnEnded(chat)) reject('Wait for the conversation to finish.')
}

export function modelApi(request, unpack, readOnly, objectId, get, settings) {
  let changing = false
  async function write(signal, action) {
    if (signal?.aborted) throw signal.reason
    if (readOnly) reject('A Chat UI session is required for writes.')
    if (changing) reject('A model change is already in progress.')
    changing = true
    try { return await action() }
    finally { changing = false }
  }
  async function models(signal) {
    const rows = list(unpack(await request(endpoint, signal)))
    if (signal?.aborted) throw signal.reason
    const ids = new Set()
    return rows.map(data => {
      const item = project(data)
      if (item.unlisted || ids.has(item.id)) reject('Ambiguous Chat UI model catalog.')
      ids.add(item.id)
      return item
    })
  }
  async function modelDetails(id, signal) {
    const raw = unpack(await request(route(id), signal))
    if (signal?.aborted) throw signal.reason
    const detail = project(raw, true)
    if (detail.id !== id || detail.unlisted) reject()
    return detail
  }
  function subscribeModel(id, signal) {
    return write(signal, async () => {
      // Both subscribe routes accept an empty POST. Only activeModel changes.
      const response = await request(route(id) + '/subscribe', signal, { method: 'POST', allowEmpty: true })
      if (response !== undefined) reject('Unexpected subscription response. Reload settings.')
      const saved = await settings(signal)
      if (saved.activeModel !== id) reject('The server did not retain the default model. Reload settings.')
      return saved
    })
  }
  function replaceModel(chat, id, signal) {
    return write(signal, async () => {
      const key = chat?.id
      if (typeof key !== 'string' || !objectId.test(key)) reject('Choose an owned conversation.')
      editable(chat)
      const previous = identifier(chat.model)
      const target = identifier(id)
      const available = await models(signal)
      if (!available.some(m => m.id === target)) reject('The replacement model is unavailable.')
      if (available.some(m => m.id === previous)) reject('The current model is still available.')
      // The old-models route is always empty. Only an explicit 404 from
      // resolveModel confirms the old ID is unavailable. Propagate outages.
      try {
        await modelDetails(previous, signal)
        reject('The current model is still available.')
      } catch (error) {
        if (error?.status !== 404) throw error
      }
      const current = await get(key, signal)
      if (signal?.aborted) throw signal.reason
      editable(current)
      // A prior write may have succeeded before its acknowledgement was lost.
      if (current.model === target) return current
      if (current.model !== previous) reject('The conversation model changed. Refresh the conversation.')
      const response = await request('/api/v2/conversations/' + key, signal, {
        method: 'PATCH', body: JSON.stringify({ model: target })
      })
      if (!response || unpack(response).success !== true) reject('Model update not acknowledged. Refresh the conversation.')
      const saved = await get(key, signal)
      if (signal?.aborted) throw signal.reason
      if (saved.model !== target) reject('The server did not retain the model. Refresh the conversation.')
      return saved
    })
  }
  async function providers(id, signal) {
    const detail = await modelDetails(id, signal)
    return Array.from(new Set(detail.providers.map(row => row.provider)))
  }
  return { models, modelDetails, providers, subscribeModel, replaceModel }
}
