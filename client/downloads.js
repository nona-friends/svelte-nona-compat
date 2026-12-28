import { previewLimit } from './preview.js'

const { Buffer } = process.getBuiltinModule('node:buffer')
const MiB = 1024 * 1024
const fileLimit = 16 * MiB
const archiveLimit = 64 * MiB
// The server returns one GridFS match for a hash, so identical uploads can
// share a MIME type. Only plain-text previews allow these aliases. The
// preview then checks UTF-8 and the upstream hash before displaying text.
const textTypes = new Set(['text/plain', 'text/markdown', 'text/csv', 'text/xml',
  'application/json', 'application/csv', 'application/xml'])

function reject(message = 'Invalid Chat UI download.') {
  const error = new Error(message)
  error.code = 'CHAT_DOWNLOAD'
  throw error
}

function checkSize(size, limit) {
  if (size > limit) reject('Download exceeds ' + limit / MiB + ' MiB.')
}

// All three pinned routes return attachments. Never take a local pathname
// from Content-Disposition, and never save a login page or a partial range.
async function readBytes(response, accept, limit, signal, preview) {
  if (!response.body) reject()
  const reader = response.body.getReader()
  try {
    const headers = response.headers
    const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    const encoding = headers.get('content-encoding')
    if (response.status !== 200 || headers.get('content-range') !== null ||
        (encoding && encoding.toLowerCase() !== 'identity') ||
        !/^attachment(?:\s*;|$)/i.test(headers.get('content-disposition') || '') ||
        (accept !== '*/*' && type !== accept &&
          !(preview && textTypes.has(accept) && textTypes.has(type)))) reject()
    const size = headers.get('content-length')
    if (size !== null && !/^\d+$/.test(size)) reject()
    const expected = size === null ? undefined : Number(size)
    checkSize(expected, limit)

    // A streamed ZIP has no known length. Bound storage independently of
    // both Content-Length and how many pieces the server splits it into.
    let data = Buffer.alloc(0)
    let used = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (signal?.aborted) throw signal.reason
      if (done) break
      const next = used + value.byteLength
      checkSize(next, limit)
      if (expected !== undefined && next > expected) reject()
      if (next > data.length) {
        const size = expected ?? Math.min(limit, Math.max(next, 65536, data.length * 2))
        const grown = Buffer.alloc(size)
        grown.set(data)
        data = grown
      }
      data.set(value, used)
      used = next
    }
    if (expected !== undefined && used !== expected) reject()
    return data.subarray(0, used)
  } catch (error) {
    try { await reader.cancel() } catch { /* Preserve the original failure. */ }
    throw error
  } finally {
    reader.releaseLock()
  }
}

function verifyTrace(bytes, id) {
  // GET /api/v2/conversations/[id]/export returns raw JSON, not SuperJSON.
  // Keep all fields (including unknown ones) and the original formatting.
  let trace
  try {
    trace = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch { reject() }
  if (trace?.format !== 'chat-ui-conversation-trace' || trace.version !== 1 ||
      trace.conversation?.id !== id.toLowerCase() || !Array.isArray(trace.conversation.messages)) reject()
}

function verifyArchive(bytes) {
  // /api/v2/export uses yazl.addBuffer: known sizes, no descriptors, and
  // local records in directory order. Check framing without extracting,
  // decompressing or using any archive name as a filesystem path.
  const u16 = i => bytes[i] + 256 * bytes[i + 1]
  const u32 = i => u16(i) + 65536 * u16(i + 2)
  function matches(offset, length, filename) {
    if (length !== filename.length) return false
    for (let j = 0; j < length; j++) {
      if (bytes[offset + j] !== filename.charCodeAt(j)) return false
    }
    return true
  }
  const end = bytes.length - 22
  if (end < 0 || u32(end) !== 0x06054b50 || u32(end + 4) || u16(end + 20)) reject()
  const count = u16(end + 10)
  const directory = u32(end + 16)
  if (count === 0xffff) reject('ZIP64 account exports are unsupported.')
  if (count < 2 || count !== u16(end + 8) || directory + u32(end + 12) !== end) reject()
  let record = directory
  let local = 0
  let conversations = 0
  let assistants = 0
  for (let i = 0; i < count; i++) {
    if (record + 46 > end || u32(record) !== 0x02014b50 || u16(record + 34) ||
        u32(record + 42) !== local || local + 30 > directory || u32(local) !== 0x04034b50) reject()
    const length = u16(record + 28)
    const name = record + 46
    const next = name + length + u16(record + 30) + u16(record + 32)
    const data = local + 30 + length + u16(local + 28)
    const size = u32(record + 20)
    const method = u16(record + 10)
    if (!length || next > end || data + size > directory || length !== u16(local + 26) ||
        (u16(record + 8) & ~0x800) || (method !== 0 && method !== 8) ||
        (method === 0 && size !== u32(record + 24)) ||
        u32(record + 8) !== u32(local + 6) || u32(record + 16) !== u32(local + 14) ||
        size !== u32(local + 18) || u32(record + 24) !== u32(local + 22)) reject()
    for (let j = 0; j < length; j++) {
      if (bytes[name + j] !== bytes[local + 30 + j]) reject()
    }
    // Both JSON files are always present, even for a new account. Attachments
    // and avatars may precede either one, and their names need not be unique.
    if (matches(name, length, 'conversations.json')) conversations++
    if (matches(name, length, 'assistants.json')) assistants++
    local = data + size
    record = next
  }
  if (record !== end || local !== directory || conversations !== 1 || assistants !== 1) reject()
}

export function downloadsApi(request, objectId, shareId, bearer) {
  async function download(path, accept, limit, signal, preview = false) {
    try {
      const response = await request(path, signal, { download: accept })
      return await readBytes(response, accept, limit, signal, preview)
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (error?.code === 'CHAT_DOWNLOAD' || Number.isInteger(error?.status)) throw error
      // Transport errors can include the URL. Never expose it to the UI.
      reject('Could not complete the download.')
    }
  }

  function saved(id, value, accept, limit, signal, preview = false) {
    if (typeof id !== 'string' || !(objectId.test(id) || shareId.test(id)) ||
        typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) reject('Invalid saved attachment.')
    if (bearer) reject('A Chat UI session is required to download this attachment.')
    return download('/conversation/' + id + '/output/' + value, accept, limit, signal, preview)
  }

  return {
    async exportTrace(id, signal) {
      if (typeof id !== 'string' || !objectId.test(id)) reject('Choose an owned conversation.')
      const bytes = await download('/api/v2/conversations/' + id + '/export', 'application/json', fileLimit, signal)
      verifyTrace(bytes, id)
      return bytes
    },
    async exportArchive(signal) {
      // The server enforces signed-in admin access, ENABLE_DATA_EXPORT
      // and a one-hour cooldown. Never probe or automatically retry a GET.
      const bytes = await download('/api/v2/export', 'application/zip', archiveLimit, signal)
      verifyArchive(bytes)
      return bytes
    },
    async downloadAttachment(id, file, signal) {
      if (signal?.aborted) throw signal.reason
      if (typeof file?.value !== 'string') reject('Invalid saved attachment.')
      const value = file.value
      if (file.type === 'base64') {
        if (value.length % 4 || value.length > Math.ceil(fileLimit / 3) * 4) reject('Invalid saved attachment.')
        const bytes = Buffer.from(value, 'base64')
        checkSize(bytes.length, fileLimit)
        if (bytes.toString('base64') !== value) reject('Invalid saved attachment.')
        return bytes
      }
      // uploadFile.ts hashes file.text(), not the raw bytes of binary
      // uploads. The hash identifies the GridFS object under this chat.
      if (file.type !== 'hash') reject('Invalid saved attachment.')
      return saved(id, value, '*/*', fileLimit, signal)
    },
    async previewBytes(id, hash, mime, signal) {
      if (signal?.aborted) throw signal.reason
      // Only the pinned MIME allowlist can supply an Accept header. Read
      // under the smaller preview limit, even on a chunked response.
      return saved(id, hash, mime, previewLimit(mime), signal, true)
    }
  }
}
