// huggingface/chat-ui d5bc26d: createShareLink.ts, ShareConversationModal,
// conversation/[id]/share and api/v2/conversations/import-share.
import { turnEnded } from './model-api.js'

const uuid = /^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$/

function reject(reason, message) {
  const error = new Error(message)
  error.code = 'CHAT_SHARE'
  error.reason = reason
  if (reason === 'uncertain') error.uncertain = true
  throw error
}

function checkBranch(chat, leafId) {
  // An imported chat may have replies below what used to be the leaf.
  // Never let messagePath silently select a different branch on a bad ID.
  if (leafId !== undefined && (typeof leafId !== 'string' || !uuid.test(leafId) ||
    !chat.messages.some(message => message.id === leafId))) {
    reject('branch', 'The selected branch is missing from this conversation.')
  }
}

function editable(chat) {
  if (chat.shared || chat.managedBy || chat.slackThreadUrl || chat.automationRepoUrl || chat.mlAssistant) {
    reject('readOnly', 'This conversation is read-only.')
  }
  if (!turnEnded(chat)) reject('busy', 'Wait for the conversation to finish.')
}

// Snapshot everything the user confirmed, including unselected branches,
// files, tool outputs, model and system prompt. The GET route generates one
// fresh clock sample per read. Keep identically named fields in user data.
function snapshot(chat) {
  function ordered(value, depth) {
    if (depth > 64) reject('invalid', 'Conversation is too deeply nested to share.')
    if (!value || typeof value !== 'object' || value instanceof Date) return value
    if (Array.isArray(value)) return value.map(item => ordered(item, depth + 1))
    const result = Object.create(null)
    for (const key of Object.keys(value).sort()) result[key] = ordered(value[key], depth + 1)
    return result
  }
  const copy = ordered(chat, 0)
  if (copy.turnState) delete copy.turnState.serverNow
  return JSON.stringify(copy)
}

export function sharingApi(request, unpack, readOnly, objectId, shareId, get, root) {
  let writing = false
  async function write(signal, action) {
    if (signal?.aborted) throw signal.reason
    if (readOnly) reject('readOnly', 'A Chat UI session is required for writes.')
    if (writing) reject('busy', 'A sharing request is already in progress.')
    writing = true
    try { return await action() }
    finally { writing = false }
  }

  function link(id, leafId) {
    const url = root + '/r/' + id + (leafId ? '?leafId=' + leafId : '')
    return { shareId: id, leafId, url }
  }

  function parse(text) {
    // A pasted link is only an ID source. Neither the link nor an arbitrary
    // public share prefix is ever a request destination. Match the configured
    // deployment path literally, before any URL decoding or normalization.
    if (typeof text === 'string') {
      if (shareId.test(text)) return link(text)
      for (const prefix of [root + '/r/', root + '/conversation/']) {
        if (!text.startsWith(prefix)) continue
        const parts = text.slice(prefix.length).split('?leafId=')
        if (shareId.test(parts[0]) &&
          (parts.length === 1 || (parts.length === 2 && uuid.test(parts[1])))) {
          return link(parts[0], parts[1])
        }
      }
    }
    reject('link', 'Use a share ID or a link from this Chat UI server.')
  }

  // A failed file copy or lost acknowledgement can follow a successful
  // database insert. Never retry a POST automatically or echo its body.
  async function post(path, signal, init, readId, pattern, warning) {
    if (signal?.aborted) throw signal.reason
    try {
      const value = readId(await request(path, signal, { method: 'POST', ...init }))
      if (typeof value === 'string' && pattern.test(value)) return value
    } catch (error) {
      if (error?.status >= 400 && error.status < 500) throw error
    }
    reject('uncertain', warning)
  }

  async function share(chat, leafId, signal) {
    if (signal?.aborted) throw signal.reason
    const id = chat?.id
    if (typeof id !== 'string' || !Array.isArray(chat.messages)) {
      reject('invalid', 'Choose a conversation to share.')
    }
    if (shareId.test(id) && chat.shared === true) {
      checkBranch(chat, leafId)
      return link(id, leafId)
    }
    return write(signal, async () => {
      if (!objectId.test(id)) reject('invalid', 'Choose an owned conversation.')
      editable(chat)
      checkBranch(chat, leafId)
      const confirmed = snapshot(chat)
      const current = await get(id, signal)
      if (signal?.aborted) throw signal.reason
      editable(current)
      // The upstream route has no conditional-write parameter. Check as
      // close to dispatch as possible. It can reuse an existing share ID.
      if (snapshot(current) !== confirmed) {
        reject('stale', 'Conversation changed. Refresh before sharing.')
      }
      const key = await post('/conversation/' + id + '/share', signal, { emptyJSON: true },
        data => data?.shareId, shareId, 'Share creation unconfirmed. The snapshot may already be public.')
      return link(key, leafId)
    })
  }

  async function openShare(text, signal) {
    if (signal?.aborted) throw signal.reason
    const target = parse(text)
    const chat = await get(target.shareId, signal)
    if (signal?.aborted) throw signal.reason
    if (chat.shared !== true) reject('invalid', 'Expected a public conversation snapshot.')
    checkBranch(chat, target.leafId)
    return { ...target, chat }
  }

  function importShare(text, signal) {
    return write(signal, async () => {
      const { shareId, leafId, url } = await openShare(text, signal)
      const id = await post('/api/v2/conversations/import-share', signal, { body: JSON.stringify({ shareId }) },
        data => unpack(data).conversationId, objectId, 'Import unconfirmed. Check History before retrying.')
      // createConversationFromShare reuses earlier imports, including local
      // continuations and renames. Load that exact owned chat without fromShare.
      let chat
      try { chat = await get(id, signal) } catch { /* The import was acknowledged. */ }
      if (chat?.shared !== false || signal?.aborted) {
        reject('readback', 'Import confirmed. Open History to find the conversation.')
      }
      if (leafId && !chat.messages.some(message => message.id === leafId)) {
        reject('readback', 'Import confirmed. The selected branch is missing. Open History.')
      }
      return { shareId, leafId, url, chat }
    })
  }

  return { share, openShare, importShare }
}
