import { buildSubtree } from './upstream/src/lib/utils/tree/buildSubtree.ts'
import { fileParts } from './attachments.js'
import { serverCatalog, toolSelection } from './tools.js'
import { preprompt, settingsApi } from './settings.js'
import { accountApi } from './account.js'
import { downloadsApi } from './downloads.js'
import { modelApi } from './model-api.js'
import { sharingApi } from './sharing.js'
import { disconnected, replayStream } from './replay.js'
import { mergeFinalAnswerContent } from './upstream/src/lib/utils/mergeFinalAnswer.ts'

const { StringDecoder } = process.getBuiltinModule('node:string_decoder')
const { Buffer } = process.getBuiltinModule('node:buffer')
const limit = 8 * 1024 * 1024
const objectId = /^[a-fA-F0-9]{24}$/
const shareId = /^[A-Za-z0-9_-]{7}$/
const uuid = /^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$/

function requireShape(condition, reason = 'Invalid Chat UI response') {
  if (!condition) throw new Error(reason)
}

function parse(text, unterminated = false) {
  try {
    return JSON.parse(text)
  } catch {
    // JSON syntax errors can contain fragments of the conversation or tokens.
    if (unterminated) throw disconnected()
    throw new Error('Invalid Chat UI JSON')
  }
}

// Chat UI serializes BSON ObjectIds as their 24-digit strings. Keep that
// representation, including the second ID alias in conversation summaries.
// Read only own paths already present in the payload, never writable paths
// supplied by metadata. No arbitrary class construction or reference revival.
function unpack(envelope) {
  requireShape(envelope && envelope.json && typeof envelope.json === 'object')
  const tags = envelope.meta?.values
  if (!tags) return envelope.json
  requireShape(typeof tags === 'object' && !Array.isArray(tags))
  function visit(value, path, depth) {
    requireShape(depth <= 64)
    const marker = Object.hasOwn(tags, path) ? tags[path] : undefined
    requireShape(marker === undefined || Array.isArray(marker))
    const tag = marker?.[0]
    if (tag === 'undefined') return undefined
    if (tag === 'Date') {
      requireShape(typeof value === 'string')
      const date = new Date(value)
      requireShape(Number.isFinite(date.getTime()))
      return date
    }
    if (Array.isArray(tag) && tag[0] === 'custom' && tag[1] === 'ObjectId') {
      requireShape(typeof value === 'string' && objectId.test(value))
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        const child = key.replaceAll('\\', '\\\\').replaceAll('.', '\\.')
        value[key] = visit(value[key], path ? path + '.' + child : child, depth + 1)
      }
    }
    return value
  }
  return visit(envelope.json, '', 0)
}

// Check the entire response before the GUI offers any branch, including
// alternatives outside the initial path. Each child must have exactly one
// inbound edge and extend that parent's ancestor list by exactly one ID.
// Those two invariants also rule out cycles without a recursive traversal.
function indexMessages({ messages, rootMessageId }) {
  requireShape(Array.isArray(messages))
  const byId = new Map()
  for (const message of messages) {
    requireShape(message && typeof message.id === 'string' && message.id && !byId.has(message.id))
    requireShape(['user', 'assistant', 'system'].includes(message.from) && typeof message.content === 'string')
    if (message.updates != null) {
      requireShape(Array.isArray(message.updates) && message.updates.every(item =>
        item && typeof item.type === 'string'))
    }
    requireShape((message.children === undefined || Array.isArray(message.children)) &&
      (message.ancestors === undefined || Array.isArray(message.ancestors)))
    byId.set(message.id, message)
  }
  const error = 'Invalid Chat UI branch'
  if (rootMessageId === undefined) {
    for (const message of messages) requireShape(!message.children?.length && !message.ancestors?.length, error)
    return byId
  }
  const root = byId.get(rootMessageId)
  requireShape(root && !root.ancestors?.length, error)
  const linked = new Set([rootMessageId])
  for (const parent of messages) {
    const prefix = parent.ancestors || []
    for (const id of parent.children || []) {
      const child = byId.get(id)
      requireShape(child && !linked.has(id), error)
      const path = child.ancestors
      requireShape(path && path.length === prefix.length + 1 && path[prefix.length] === parent.id, error)
      for (let i = 0; i < prefix.length; i++) requireShape(path[i] === prefix[i], error)
      linked.add(id)
    }
  }
  requireShape(linked.size === messages.length, error)
  return byId
}

function conversation(chat, expectedId) {
  requireShape(chat.id === expectedId && typeof chat.title === 'string' && typeof chat.model === 'string')
  indexMessages(chat)
  return chat
}

// The page starts at the chosen message (last by default) and follows
// the most recent child. buildSubtree also handles legacy linear histories.
export function messagePath(chat, selectedId) {
  const byId = indexMessages(chat)
  if (!chat.messages.length) return []
  const selected = byId.get(selectedId) || chat.messages[chat.messages.length - 1]
  const path = buildSubtree(chat, selected.id)
  let node = selected
  while (node.children?.length) {
    node = byId.get(node.children[node.children.length - 1])
    path.push(node)
  }
  return path
}

// A client is confined to one deployment. Chat UI refreshes its session
// cookie at Path=/ on POST. Never share this in-memory jar across clients.
function session(url, initial) {
  const cookies = new Map()
  function put(pair, expiry) {
    const i = pair.indexOf('=')
    requireShape(i > 0 && /^[\w.-]+$/.test(pair.slice(0, i)) &&
      /^[\x21-\x2b\x2d-\x3a\x3c-\x7e]*$/.test(pair.slice(i + 1)), 'Invalid Chat UI cookie')
    cookies.set(pair.slice(0, i), { pair, expiry })
    requireShape(cookies.size <= 32, 'Too many Chat UI cookies')
  }
  if (initial) {
    requireShape(typeof initial === 'string' && initial.length <= 8192 && !/[\r\n]/.test(initial), 'Invalid Chat UI cookie')
    for (const pair of initial.split(';')) put(pair.trim(), Infinity)
  }
  return {
    clear() { cookies.clear() },
    read() {
      const pairs = []
      for (const item of cookies.values()) if (item.expiry > Date.now()) pairs.push(item.pair)
      const value = pairs.join('; ')
      requireShape(value.length <= 8192, 'Chat UI cookies too large')
      return value
    },
    update(headers, requestPath) {
      // Nona coalesces Set-Cookie. An Expires date also contains a comma.
      const raw = headers.get('set-cookie')
      if (!raw) return
      const lines = headers.getSetCookie ? headers.getSetCookie() : raw.split(/,\s*(?=[\w.-]+=)/)
      for (const line of lines) {
        const fields = line.split(';')
        const pair = fields.shift().trim()
        let allowed = true
        let scope = requestPath.slice(0, requestPath.lastIndexOf('/')) || '/'
        let expiry = Infinity
        let maxAge
        for (const field of fields) {
          const [name, value] = field.trim().split('=')
          const key = name.toLowerCase()
          if (key === 'secure' && url.protocol !== 'https:') allowed = false
          if (key === 'domain' && value !== url.hostname) allowed = false
          if (key === 'path' && value?.startsWith('/')) scope = value
          if (key === 'expires') expiry = Date.parse(value)
          if (key === 'max-age') maxAge = Number(value)
        }
        if (maxAge !== undefined) expiry = Date.now() + maxAge * 1000
        // Retain only cookies applicable to the whole configured deployment.
        const base = url.pathname.replace(/\/+$/, '') + '/'
        if (allowed && base.startsWith(scope.endsWith('/') ? scope : scope + '/')) put(pair, expiry)
      }
    }
  }
}

function httpError(status) {
  const error = new Error('Chat UI HTTP ' + status)
  error.status = status
  return error
}

async function readBody(response, onChunk, allowEmpty, budget, completeChat) {
  if (allowEmpty && !response.body) return undefined
  requireShape(response.body, 'Empty Chat UI response')
  const reader = response.body.getReader()
  const decoder = new StringDecoder('utf8')
  let total = 0
  try {
    // Detail responses contain the entire tree and tool updates, including
    // off-path turns. Give a single tree the same ceiling as a streamed turn.
    const max = budget ? Math.min(limit, budget.remaining) : onChunk || completeChat ? 4 * limit : limit
    function checkSize(bytes) {
      if (!(bytes > max)) return
      if (completeChat) {
        const error = new Error('Conversation response exceeds the ' + max / 1048576 + ' MiB limit.')
        error.code = 'CHAT_LIMIT'
        throw error
      }
      throw new Error('Chat UI response too large')
    }
    const size = Number(response.headers.get('content-length'))
    checkSize(size)
    const chunks = []
    for (;;) {
      let part
      try { part = await reader.read() }
      catch (error) {
        if (error.name !== 'AbortError') throw disconnected()
        throw error
      }
      if (part.done) break
      total += part.value.byteLength
      checkSize(total)
      const chunk = decoder.write(part.value)
      if (!onChunk) chunks.push(chunk)
      else if (onChunk(chunk) === true) {
        // A named SSE end is terminal even if the peer keeps HTTP open.
        try { await reader.cancel() } catch {}
        return
      }
    }
    if (budget) budget.remaining -= total
    if (allowEmpty && total === 0) return undefined
    const end = decoder.end()
    if (onChunk) onChunk(end)
    else return parse(chunks.join('') + end)
  } catch (error) {
    try { await reader.cancel() } catch { /* Already aborted. */ }
    throw error
  } finally {
    reader.releaseLock()
  }
}

function updates(onEvent, signal) {
  let pending = []
  let length = 0
  let text = ''
  let final = false
  let finished = false
  let interrupted = false
  let hadTools = false
  function accept(line, unterminated = false) {
    if (signal?.aborted) throw signal.reason
    if (!line.trim()) return
    const event = parse(line, unterminated)
    requireShape(event && typeof event.type === 'string')
    if (event.type === 'tool') hadTools = true
    if (event.type === 'stream') {
      requireShape(typeof event.token === 'string')
      // The upstream handler pads each token to at least 16 characters.
      event.token = event.token.replaceAll('\0', '')
      text += event.token
    } else if (event.type === 'finalAnswer') {
      requireShape(typeof event.text === 'string')
      final = true
      interrupted = event.interrupted === true
      text = mergeFinalAnswerContent({ existing: text, finalText: event.text, hadTools, isInterrupted: interrupted })
    } else if (event.type === 'status') {
      if (event.status === 'error') {
        if (Number.isInteger(event.statusCode) && event.statusCode >= 400 && event.statusCode <= 599) {
          throw httpError(event.statusCode)
        }
        throw new Error('Chat UI generation failed')
      }
      if (event.status === 'finished') finished = true
    }
    if (onEvent) onEvent(event)
  }
  return {
    push(chunk) {
      // Bound one record even when its final bytes and newline arrive
      // together, and avoid repeatedly scanning a long partial JSON line.
      let start = 0
      while (start < chunk.length) {
        const stop = chunk.indexOf('\n', start)
        const piece = chunk.slice(start, stop < 0 ? chunk.length : stop)
        length += piece.length
        requireShape(length <= limit, 'Chat UI event too large')
        pending.push(piece)
        if (stop < 0) break
        accept(pending.join(''))
        pending = []
        length = 0
        start = stop + 1
      }
    },
    result() {
      // EOF can split a JSONL record. Recover using the run's snapshot,
      // while still accepting a complete final record without a newline.
      accept(pending.join(''), true)
      if (!final && !finished) throw disconnected()
      return { text, interrupted }
    }
  }
}

export function createClient(base, options = {}) {
  let url
  try { url = new URL(base) } catch { throw new Error('Invalid Chat UI URL') }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  requireShape((url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
    !url.username && !url.password && !url.search && !url.hash, 'Invalid Chat UI URL')
  const root = url.origin + url.pathname.replace(/\/+$/, '')
  let token = options.token
  requireShape(!token || (typeof token === 'string' && !options.cookie && token.length <= 8192 &&
    /^[!-~]+$/.test(token)), 'Invalid Chat UI credentials')
  const jar = session(url, options.cookie)
  let catalog = []
  let closed = false

  function disconnect() {
    closed = true
    token = undefined
    jar.clear()
    catalog = []
  }

  async function request(path, signal, init = {}) {
    requireShape(!closed, 'Chat UI session is closed')
    if (signal?.aborted) throw signal.reason
    const { method = 'GET', body, type = 'application/json', onChunk, budget } = init
    const headers = { accept: init.download || (init.sse ? 'text/event-stream'
      : onChunk ? 'application/jsonl, application/json' : 'application/json') }
    if (init.download) headers['accept-encoding'] = 'identity'
    const cookie = jar.read()
    if (cookie) headers.cookie = cookie
    if (token) {
      // The server accepts bearer authentication under /api/ only. Desktop
      // bearer sessions stay read-only even on routes that also support PATCH.
      requireShape(method === 'GET' && path.startsWith('/api/'), 'A Chat UI session is required for writes')
      headers.authorization = 'Bearer ' + token
    }
    // The v2 DELETE routes take no payload. Origin applies to these
    // mutations just as it does to the JSON and multipart writes.
    if (method !== 'GET') headers.origin = url.origin
    if (init.emptyJSON) headers['content-type'] = 'application/json'
    if (body !== undefined) {
      requireShape(Buffer.byteLength(body) <= limit, 'Chat UI request too large')
      headers['content-type'] = type
    }
    let response
    try { response = await fetch(root + path, { method, headers, body, signal, redirect: 'manual' }) }
    catch (error) {
      if (signal?.aborted) throw signal.reason
      throw disconnected()
    }
    try {
      requireShape(!closed, 'Chat UI session is closed')
      // SvelteKit expires the session and redirects to the deployment root.
      // Never follow a redirect with caller credentials.
      if (init.logout && response.status === 302) {
        const location = response.headers.get('location')
        requireShape(method === 'POST' && path === '/logout' &&
          (location === root + '/' || location === root.slice(url.origin.length) + '/'),
          'Unexpected sign-out destination')
        disconnect()
        if (response.body) try { await response.body.cancel() } catch {}
        return true
      }
      // Only this route can return a usable receipt with HTTP 409. Ignore
      // the server's error text, which can contain private form data.
      if (init.elicitation && response.status === 409) {
        const result = await readBody(response, undefined, false, { remaining: 16384 })
        if (result?.ok !== false || !result.answered) throw httpError(409)
        requireShape(!closed, 'Chat UI session is closed')
        jar.update(response.headers, url.pathname.replace(/\/+$/, '') + path)
        return { conflict: true, receipt: result.answered }
      }
      if (!response.ok) throw httpError(response.status)
      if (init.logout) throw new Error('Unconfirmed sign-out')
      if (init.sse) requireShape(response.status === 200 &&
        response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'text/event-stream',
        'Invalid Chat UI event stream')
      if (!token) jar.update(response.headers, url.pathname.replace(/\/+$/, '') + path)
    } catch (error) {
      if (response.body) {
        try { await response.body.cancel() } catch { /* Keep the HTTP status. */ }
      }
      throw error
    }
    // The download reader takes ownership of the raw response stream.
    if (init.download) return response
    if (init.elicitation) return { receipt: await readBody(response, undefined, false, { remaining: 16384 }) }
    return readBody(response, onChunk, method === 'PATCH' || init.allowEmpty, budget, init.completeChat)
  }

  async function historyPage(page, signal, budget) {
    requireShape(Number.isSafeInteger(page) && page >= 0, 'Invalid Chat UI page')
    const data = unpack(await request('/api/v2/conversations?p=' + page, signal, { budget }))
    requireShape(Array.isArray(data.conversations) && typeof data.hasMore === 'boolean')
    const seen = new Set()
    for (const item of data.conversations) {
      requireShape(item && typeof item.title === 'string')
      const id = item._id ?? item.id
      requireShape(typeof id === 'string' && objectId.test(id) && !seen.has(id) &&
        (item.id == null || item.id === id))
      item.id = id
      seen.add(id)
    }
    return data
  }

  // The server exposes only page numbers. Moving chats can appear twice
  // during a scan. Keep the first occurrence in the server's newest-first
  // order, and never publish a partially loaded index as a complete one.
  async function scanHistory(needle, signal) {
    const conversations = []
    const seen = new Set()
    const budget = { remaining: 4 * limit }
    for (let page = 0; ; page++) {
      const data = await historyPage(page, signal, budget)
      if (signal?.aborted) throw signal.reason
      const before = seen.size
      for (const item of data.conversations) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        if (!needle || item.title.toLowerCase().includes(needle)) conversations.push(item)
      }
      if (!data.hasMore) return conversations
      requireShape(seen.size > before, 'Chat UI pagination did not advance')
    }
  }

  async function get(id, signal) {
    requireShape(typeof id === 'string' && (objectId.test(id) || shareId.test(id)), 'Invalid Chat UI ID')
    return conversation(unpack(await request('/api/v2/conversations/' + id, signal, { completeChat: true })), id)
  }
  const profile = settingsApi(request, unpack, !!token)
  const continuations = new WeakMap()
  return {
    address: root, disconnect,
    ...accountApi(request, unpack, !!token, root),
    ...profile,
    ...sharingApi(request, unpack, !!token, objectId, shareId, get, root),
    ...modelApi(request, unpack, !!token, objectId, get, profile.settings),
    ...downloadsApi(request, objectId, shareId, !!token),
    async answer(id, question, answer, servers, signal) {
      requireShape(!token && typeof id === 'string' && objectId.test(id), 'Choose an owned conversation')
      const { elicitationId, action, content } = answer
      requireShape(typeof elicitationId === 'string' && uuid.test(elicitationId) &&
        elicitationId === question.elicitationId && ['accept', 'decline', 'cancel'].includes(action) &&
        (content === undefined || (action === 'accept' && question.mode === 'form' && content !== null &&
          typeof content === 'object' && !Array.isArray(content))), 'Invalid question response')
      const selection = toolSelection(catalog, servers)
      const assistant = question.source === 'assistant'
      const { receipt, conflict } = await request('/conversation/' + id + '/elicitation', signal, {
        method: 'POST', elicitation: true,
        body: JSON.stringify({ elicitationId, action, content, ...(assistant ? selection : {}) })
      })
      requireShape(receipt && (conflict ? ['accept', 'decline', 'cancel'].includes(receipt.action) : receipt.ok === true) &&
        typeof receipt.resume === 'boolean' && (!assistant || !receipt.resume) &&
        (receipt.messageId === undefined || (typeof receipt.messageId === 'string' && uuid.test(receipt.messageId) &&
          (question.messageId === 'live' || question.messageId === receipt.messageId))),
        'Invalid Chat UI question receipt')
      const result = { already: !!conflict, resume: receipt.resume, action: conflict ? receipt.action : action }
      if (receipt.resume) {
        const messageId = receipt.messageId ?? question.messageId
        requireShape(typeof messageId === 'string' && uuid.test(messageId), 'Missing parked message')
        continuations.set(result, { id, messageId, elicitationId, selection })
      }
      return result
    },
    async resume(receipt, generationId, onEvent, signal) {
      const parked = continuations.get(receipt)
      requireShape(parked && typeof generationId === 'string' && uuid.test(generationId),
        'Expected an unused continuation for this session')
      continuations.delete(receipt)
      const boundary = '----NonaChatUI' + crypto.randomUUID().replaceAll('-', '')
      const data = JSON.stringify({ id: parked.messageId, resumeElicitationId: parked.elicitationId,
        generationId, is_retry: false, is_continue: false, ...parked.selection })
      const body = '--' + boundary + '\r\nContent-Disposition: form-data; name="data"\r\n\r\n' +
        data + '\r\n--' + boundary + '--\r\n'
      const stream = updates(onEvent, signal)
      let received = false
      await request('/conversation/' + parked.id, signal, {
        method: 'POST', body, type: 'multipart/form-data; boundary=' + boundary,
        onChunk(chunk) { if (chunk.length) received = true; stream.push(chunk) }
      })
      // When another client already claimed the continuation, upstream
      // sends an empty stream. Read the existing turn instead of retrying.
      return received ? stream.result() : null
    },
    get,
    async replay(id, message, onEvent, backoff, signal) {
      requireShape(typeof id === 'string' && objectId.test(id), 'Invalid Chat UI ID')
      requireShape(!token, 'A Chat UI session is required for replay')
      return replayStream(request, id, message, onEvent, backoff, signal)
    },
    list(page = 0, signal) {
      return historyPage(page, signal)
    },
    history(signal) {
      return scanHistory('', signal)
    },
    async search(query, signal) {
      // The upstream index accepts only a page number. Filter titles on
      // this device, without transmitting the query or fetching message bodies.
      requireShape(typeof query === 'string', 'Invalid Chat UI search')
      const needle = query.trim().toLowerCase()
      if (!needle) return historyPage(0, signal)
      return { conversations: await scanHistory(needle, signal), hasMore: false }
    },
    async deleteConversation(id, signal) {
      requireShape(typeof id === 'string' && objectId.test(id), 'Invalid Chat UI ID')
      const response = await request('/api/v2/conversations/' + id, signal, { method: 'DELETE' })
      requireShape(unpack(response).success === true)
    },
    async deleteAll(signal) {
      // DELETE /api/v2/conversations returns a SuperJSON number, including
      // zero. A missing body or a success object cannot confirm this action.
      const response = await request('/api/v2/conversations', signal, { method: 'DELETE' })
      requireShape(Number.isSafeInteger(response?.json) && response.json >= 0)
      return response.json
    },
    async rename(id, value, signal) {
      requireShape(typeof id === 'string' && objectId.test(id), 'Invalid Chat UI ID')
      requireShape(typeof value === 'string', 'Invalid Chat UI title')
      const title = value.trim()
      // Match EditConversationModal and the service's applyConversationSettings.
      const saved = title.replace(/<\/?think>/gi, '').trim()
      requireShape(saved.length && title.length <= 100, 'Invalid Chat UI title')
      const response = await request('/api/v2/conversations/' + id, signal, {
        method: 'PATCH', body: JSON.stringify({ title })
      })
      // The pinned v2 route returns a SuperJSON acknowledgement. Also
      // tolerate a successful PATCH with no representation, without retrying.
      if (response !== undefined) requireShape(unpack(response).success === true)
      return saved
    },
    async servers(signal) {
      // This route returns plain JSON. Keep a private snapshot so only
      // unchanged choices from this deployment can enter a generation.
      const entries = await request('/api/mcp/servers', signal)
      if (signal?.aborted) throw signal.reason
      catalog = serverCatalog(entries)
      return catalog.map(server => ({ ...server }))
    },
    async toolsOverrides(signal) {
      const settings = unpack(await request('/api/v2/user/settings', signal))
      const overrides = settings.toolsOverrides ?? {}
      requireShape(typeof overrides === 'object' && !Array.isArray(overrides) &&
        Object.values(overrides).every(value => typeof value === 'boolean'))
      return overrides
    },
    async create(model, signal, settings) {
      requireShape(typeof model === 'string' && model.trim(), 'Missing Chat UI model')
      const body = JSON.stringify({ model, preprompt: preprompt(settings, model) })
      const raw = await request('/conversation', signal, { method: 'POST', body })
      // POST /conversation returns the inserted ObjectId as a string and
      // a second, nested SuperJSON string carrying the newly created chat.
      requireShape(raw && typeof raw.conversationId === 'string' && objectId.test(raw.conversationId) &&
        typeof raw.conversation === 'string')
      return conversation(unpack(parse(raw.conversation)), raw.conversationId)
    },
    // Aborting a local read only detaches this client. The server's separate
    // stop request cancels queued inputs and marks the conversation for abort.
    // Its acknowledgement can precede the final saved text. The generation ID
    // associates the displayed UTF-16 length with this run, not the abort itself.
    async stop(id, point, signal) {
      requireShape(typeof id === 'string' && objectId.test(id), 'Invalid Chat UI ID')
      let body
      // Reattached clients did not start the producer. Match the pinned
      // page and omit the stop point instead of clamping another run.
      if (point !== undefined) {
        const { generationId, seenContentLength } = point
        requireShape(typeof generationId === 'string' && uuid.test(generationId) && Number.isSafeInteger(seenContentLength) &&
          seenContentLength >= 0, 'Invalid Chat UI stop point')
        body = JSON.stringify({ generationId, seenContentLength })
      }
      const data = await request('/conversation/' + id + '/stop-generating', signal, {
        method: 'POST', body
      })
      requireShape(data && Array.isArray(data.cancelledQueuedInputs))
      return data
    },
    async send(id, payload, onEvent, signal) {
      requireShape(typeof id === 'string' && objectId.test(id), 'Invalid Chat UI ID')
      requireShape(!token, 'A Chat UI session is required for writes')
      // With is_retry, id identifies the selected message itself. A user edit
      // supplies new inputs. An assistant retry must omit inputs altogether.
      requireShape(payload.is_retry === undefined || typeof payload.is_retry === 'boolean',
        'Invalid Chat UI retry flag')
      const retry = payload.is_retry === true
      if (payload.id !== undefined || retry) {
        requireShape(typeof payload.id === 'string' && uuid.test(payload.id), 'Invalid Chat UI parent ID')
      }
      if (payload.generationId !== undefined) {
        requireShape(typeof payload.generationId === 'string' && uuid.test(payload.generationId), 'Invalid Chat UI generation ID')
      }
      requireShape((retry && payload.id && payload.inputs === undefined) ||
        (typeof payload.inputs === 'string' && payload.inputs.trim()), 'Missing Chat UI prompt')
      const data = JSON.stringify({
        inputs: payload.inputs, id: payload.id, is_retry: retry, is_continue: false,
        generationId: payload.generationId || crypto.randomUUID(),
        ...toolSelection(catalog, payload.servers)
      })
      // JSON.stringify escapes line breaks, so a value cannot inject a second
      // multipart delimiter. Nona fetch accepts string or byte bodies only.
      const boundary = '----NonaChatUI' + crypto.randomUUID().replaceAll('-', '')
      const files = payload.files ?? []
      requireShape(payload.inputs !== undefined || !files.length, 'No files on assistant retry')
      const body = '--' + boundary + '\r\nContent-Disposition: form-data; name="data"\r\n\r\n' +
        data + '\r\n' + fileParts(files, boundary, retry) + '--' + boundary + '--\r\n'
      const stream = updates(onEvent, signal)
      await request('/conversation/' + id, signal, {
        method: 'POST', body, type: 'multipart/form-data; boundary=' + boundary, onChunk: stream.push
      })
      return stream.result()
    }
  }
}
