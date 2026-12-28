import { mergeFinalAnswerContent } from './upstream/src/lib/utils/mergeFinalAnswer.ts'

// Native fetch has a streaming body but no EventSource. Follow the pinned
// /conversation/[id]/stream protocol, with a fresh fromSeq on each open.
const recordLimit = 8 * 1024 * 1024
const stallMs = 10000

export function disconnected() {
  const error = new Error('Incomplete Chat UI stream')
  error.code = 'CHAT_DISCONNECTED'
  return error
}

function valid(value) {
  if (!value) throw new Error('Invalid Chat UI replay')
}

function payload(text) {
  try { return JSON.parse(text) }
  catch { throw new Error('Invalid Chat UI replay') }
}

function events(receive) {
  let event = '', id = ''
  let parts = [], data = []
  let size = 0
  function line(text) {
    if (text.endsWith('\r')) text = text.slice(0, -1)
    if (!text) {
      if (data.length) receive(event, id, data.join('\n'))
      event = id = ''
      data = []
      size = 0
      return
    }
    const separator = text.indexOf(':')
    if (separator <= 0) return
    const field = text.slice(0, separator)
    const value = text.slice(separator + 1).replace(/^ /, '')
    if (field === 'data') data.push(value)
    if (field === 'event') event = value
    if (field === 'id') id = value
  }
  return chunk => {
    for (let at = 0; at < chunk.length;) {
      const end = chunk.indexOf('\n', at)
      const piece = chunk.slice(at, end < 0 ? chunk.length : end)
      size += piece.length + 1
      valid(size <= recordLimit)
      parts.push(piece)
      if (end < 0) break
      line(parts.join(''))
      parts = []
      at = end + 1
    }
    // A socket close inside a record never commits that sequence.
  }
}

function delay(ms, signal) {
  if (signal?.aborted) throw signal.reason
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

// conversationRequest.ts resumes a parked tool call in its original message.
// Later answers may already exist, including on another branch. Only a live
// turn pointer takes priority over the usual last-assistant fallback.
export function activeTurn(chat) {
  if (!Array.isArray(chat?.messages)) return
  const state = chat.turnState
  if (typeof state?.messageId === 'string' && state.messageId &&
      ['running', 'waiting', 'awaiting_input'].includes(state.status)) {
    const active = chat.messages.find(m => m.from === 'assistant' && m.id === state.messageId)
    if (active) return active
  }
  return chat.messages.findLast(m => m.from === 'assistant')
}

export async function replayStream(request, id, message, onEvent, backoff, signal) {
  let cursor = message?.materializedSeq ?? 0
  valid(message?.from === 'assistant' && typeof message.id === 'string' && message.id.length > 0 &&
    message.id.length <= 256 && message.id.isWellFormed() && Number.isSafeInteger(cursor) && cursor >= 0)
  const path = '/conversation/' + id + '/stream?messageId=' + encodeURIComponent(message.id) + '&fromSeq='
  let failures = 0, remaining = 4 * recordLimit
  for (;;) {
    if (signal?.aborted) throw signal.reason
    const start = cursor
    const opened = Date.now()
    let heartbeat = false
    const controller = new AbortController()
    const abort = () => controller.abort()
    let timer, status
    function watchdog() {
      clearTimeout(timer)
      timer = setTimeout(abort, stallMs)
    }
    const push = events((event, key, data) => {
      if (status || controller.signal.aborted) return
      if (event === 'update') {
        const seq = Number(key)
        valid(/^\d+$/.test(key) && Number.isSafeInteger(seq))
        if (seq <= cursor) return
        const update = payload(data)
        valid(update && typeof update.type === 'string')
        if (update.type === 'stream') {
          valid(typeof update.token === 'string')
          update.token = update.token.replaceAll('\0', '')
        }
        if (update.type === 'finalAnswer') valid(typeof update.text === 'string')
        onEvent(update, seq)
        cursor = seq
      } else if (event === 'end') {
        status = payload(data)?.status
        valid(typeof status === 'string' && status.length)
      } else if (event === 'heartbeat') heartbeat = true
      else if (event !== 'caughtUp') return
      watchdog()
    })
    signal?.addEventListener('abort', abort, { once: true })
    try {
      watchdog()
      await request(path + cursor, controller.signal, {
        sse: true,
        onChunk(chunk) {
          remaining -= chunk.length
          valid(remaining >= 0)
          push(chunk)
          return !!status
        }
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (!controller.signal.aborted && error.code !== 'CHAT_DISCONNECTED') throw error
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    if (signal?.aborted) throw signal.reason
    // A freshly persisted reply can precede registration of its writer.
    // Retry that subscription, never the generation that produced it.
    if (status && (status !== 'gone' || failures >= 3)) return { status, cursor }
    // Plain EOF is a reconnect, including the server's normal lifetime
    // cap. Back off and bound successive retries without any progress.
    const healthy = heartbeat && Date.now() - opened >= 30000
    failures = cursor > start || healthy ? 1 : failures + 1
    if (failures > 3) throw disconnected()
    await delay(backoff(failures), signal)
  }
}

// A broken POST may already have created a branch. Only a new snapshot
// carrying this exact run authorizes adopting it and clearing the composer.
// This function never resubmits the request.
export async function recoverPost(client, id, generationId, backoff, signal) {
  for (let n = 0; n <= 3; n++) {
    if (n) await delay(backoff(n), signal)
    if (signal.aborted) throw signal.reason
    let chat
    try { chat = await client.get(id, signal) }
    catch (error) {
      if (signal.aborted) throw signal.reason
      if (error.code === 'CHAT_DISCONNECTED') continue
      throw error
    }
    if (signal.aborted) throw signal.reason
    const message = chat.messages.findLast(m => m.from === 'assistant')
    if (message?.generationId === generationId) return chat
  }
  throw disconnected()
}

export function replyStatus(chat, generationId, result) {
  const message = chat.messages.findLast(m => m.from === 'assistant' && m.generationId === generationId)
  const state = chat.turnState
  if (message && ((state?.status === 'failed' && (!state.messageId || state.messageId === message.id)) ||
      message.updates?.findLast(u => u.type === 'turnState')?.state === 'failed')) return 'Generation failed'
  return result?.interrupted || message?.interrupted ? 'Generation interrupted' : 'Reply received'
}

// The turn-state document can be newer than the embedded assistant.
// Give the final conversation write time to catch up before clearing the
// live preview. Only a confirmed snapshot may replace it.
export async function settledReply(client, id, turn, target, backoff, signal) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await delay(backoff(attempt), signal)
    if (signal.aborted) throw signal.reason
    let saved
    try { saved = await client.get(id, signal) }
    catch (error) {
      if (signal.aborted) throw signal.reason
      if (error.code === 'CHAT_DISCONNECTED') continue
      throw error
    }
    if (signal.aborted) throw signal.reason
    const reply = saved.messages.find(m => m.id === turn.id && m.from === 'assistant')
    if (reply && target(saved)?.id !== turn.id) return { saved, reply }
  }
  throw disconnected()
}

// Keep only one progress record per tool and a bounded number of calls.
export function toolEvents() {
  const calls = new Map()
  return update => {
    if (update.type !== 'tool' || typeof update.uuid !== 'string' || update.uuid.length > 256 ||
        !['call', 'eta', 'progress', 'result', 'error'].includes(update.subtype)) return
    if (!calls.has(update.uuid)) calls.set(update.uuid, new Map())
    calls.get(update.uuid).set(update.subtype, update)
    if (calls.size > 24) calls.delete(calls.keys().next().value)
    return Array.from(calls.values()).flatMap(parts => Array.from(parts.values()))
  }
}

// Build a display-only message. The server snapshot and its materialized
// cursor must remain a matched pair, even when the user changes branches.
export function replayMessage(source) {
  const collect = toolEvents()
  let tools = []
  const questions = []
  let state
  const message = { ...source }
  for (const row of source.updates ?? []) {
    if (row.type === 'tool') tools = collect(row) ?? tools
    if (row.type === 'elicitation') questions.push(row)
    if (row.type === 'turnState') state = row
  }
  return update => {
    if (update.type === 'stream') message.content += update.token
    else if (update.type === 'finalAnswer') {
      message.content = mergeFinalAnswerContent({
        existing: message.content, finalText: update.text,
        hadTools: !!tools.length, isInterrupted: update.interrupted === true
      })
    } else if (update.type === 'turnState') state = update
    else if (update.type === 'tool') tools = collect(update) ?? tools
    else if (update.type === 'elicitation') questions.push(update)
    else if (update.type === 'routerMetadata') message.routerMetadata = { model: update.model }
    else if (update.type === 'file') {
      const files = Array.isArray(message.files) ? message.files : []
      if (files.length < 100) message.files = [...files, { name: update.name }]
    } else return
    const updates = questions.length ? [...tools, ...questions] : tools
    return { ...message, updates: state ? [...updates, state] : updates }
  }
}
