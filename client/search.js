import { caption, chunk, chunkSize } from './display.js'

// Literal Unicode case-insensitive matching. Keep the original UTF-16 index
// even if lowercasing the text would change its length before the match.
function pattern(query) {
  const text = query.trim()
  return text ? new RegExp(text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'iu') : null
}

function snippet(text, at, length) {
  let start = Math.max(0, at - 28)
  if (start && /[\udc00-\udfff]/.test(text[start])) start--
  let end = Math.min(text.length, at + Math.min(length, 48) + 40)
  if (end < text.length && /[\udc00-\udfff]/.test(text[end])) end--
  const excerpt = caption(text.slice(start, end)).replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, ' ')
  // Do not retain a backing string containing the entire answer.
  return (start ? '…' : '') + Array.from(excerpt).join('') + (end < text.length ? '…' : '')
}

// /api/v2/conversations?p=... projects summaries only. Use the complete,
// deduplicated index returned by session.history, reading one chat at a time.
// The query never enters a request. Publish only a complete list of hits.
export async function searchMessages(client, rows, query, signal, progress) {
  const literal = pattern(query)
  const hits = []
  if (!literal) return hits
  let retained = 0
  for (let i = 0; i < rows.length; i++) {
    if (signal?.aborted) throw signal.reason
    const row = rows[i]
    progress?.(i + 1, rows.length)
    let chat
    try { chat = await client.get(row.id, signal) }
    catch (error) {
      if (signal?.aborted) throw signal.reason
      if (error.status !== 404 && error.code !== 'CHAT_LIMIT') throw error
      const failure = new Error('Search stopped at chat ' + (i + 1) + ' of ' + rows.length + '. ' +
        (error.status === 404 ? 'Chat unavailable. Refresh history.' : error.message))
      failure.code = 'CHAT_SEARCH'
      throw failure
    }
    if (signal?.aborted) throw signal.reason
    // get() validates the complete tree. Iterate the stored message list
    // exactly once, including siblings outside the default branch.
    for (let j = 0; j < chat.messages.length; j++) {
      const message = chat.messages[j]
      if (message.from !== 'user' && message.from !== 'assistant') continue
      const result = literal.exec(message.content)
      if (!result) continue
      const excerpt = snippet(message.content, result.index, result[0].length)
      retained += message.id.length + excerpt.length + 64
      if (retained > 8 * 1024 * 1024) {
        const error = new Error('Too many matching messages. Use a longer phrase.')
        error.code = 'CHAT_SEARCH'
        throw error
      }
      hits.push({ row, messageId: message.id, from: message.from, number: j + 1, excerpt })
    }
  }
  return hits
}

// Trees can change after a scan. Validate the exact message before passing
// its ID to messagePath, which otherwise defaults to the latest branch.
export function matchPosition(chat, hit, query) {
  if (chat.id !== hit.row.id) return -1
  const message = chat.messages.find(m => m.id === hit.messageId)
  if (!message || message.from !== hit.from) return -1
  return pattern(query)?.exec(message.content)?.index ?? -1
}

// GTK opens a fresh text view at the beginning. Keep the phrase near the
// top even inside a single 20,000-unit chunk. Previous pages retain every
// character and the context before the hit includes at most two newlines.
export function matchSplit(text, at) {
  if (at <= 224 && text.slice(0, at).split(/[\n\r]/).length <= 5) return 0
  let start = Math.max(0, at - 48)
  let breaks = 0
  for (let i = at - 1; i >= start; i--) {
    if ((text[i] === '\n' || text[i] === '\r') && ++breaks > 2) {
      start = i + 1
      break
    }
  }
  return start && /[\udc00-\udfff]/.test(text[start]) ? start - 1 : start
}

export function transcriptChunk(text, page, split) {
  if (!split) return chunk(text, page)
  const before = Math.ceil(split / chunkSize)
  return page < before ? chunk(text.slice(0, split), page) : chunk(text.slice(split), page - before)
}
