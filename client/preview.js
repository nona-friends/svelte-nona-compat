import { validName } from './attachments.js'
import { IMAGE_MIME_ALLOWLIST_DEFAULT, TEXT_MIME_ALLOWLIST } from './upstream/src/lib/constants/mime.ts'

const { Buffer } = process.getBuiltinModule('node:buffer')
const { createHash } = process.getBuiltinModule('node:crypto')
const { crc32 } = process.getBuiltinModule('node:zlib')
const MiB = 1024 * 1024

function reject(message = 'Invalid attachment preview.') {
  const error = new Error(message)
  error.code = 'CHAT_PREVIEW'
  throw error
}

export function previewLimit(mime) {
  if (IMAGE_MIME_ALLOWLIST_DEFAULT.includes(mime)) return 8 * MiB
  if (typeof mime === 'string' && (TEXT_MIME_ALLOWLIST.includes('text/*') &&
      /^text\/[a-z0-9.+_-]{1,64}$/.test(mime) ||
      (mime.startsWith('application/') && TEXT_MIME_ALLOWLIST.includes(mime)))) return MiB
  reject('Preview supports UTF-8 text, PNG and JPEG attachments.')
}

function inline(value, limit) {
  if (typeof value !== 'string' || !value || value.length % 4 || value.length > Math.ceil(limit / 3) * 4) reject()
  let data
  try { data = Buffer.from(value, 'base64') } catch { reject() }
  if (data.length > limit || data.toString('base64') !== value) reject()
  return data
}

function dimensions(width, height) {
  if (!width || !height) reject()
  if (width > 4096 || height > 4096 || width * height > 8 * 1024 * 1024) {
    reject('Image too large. Preview allows 4096 pixels per side and 8 megapixels in total.')
  }
  return { width, height }
}

function u16(data, i) {
  return data[i] * 256 + data[i + 1]
}
function u32(data, i) {
  return u16(data, i) * 65536 + u16(data, i + 2)
}

// Check the full PNG container before handing its original bytes to GTK.
// Only a single image is supported. Bound chunk processing independently
// of the total length and do not inflate pixel data in the UI thread.
function png(data) {
  if (u32(data, 0) !== 0x89504e47 || u32(data, 4) !== 0x0d0a1a0a) reject()
  const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
  let frame, color, depth, palette = false, compressed = 0, ended = false
  let offset = 8
  for (let count = 0; count < 8192 && offset + 12 <= data.length; count++) {
    const length = u32(data, offset)
    const start = offset + 8
    const end = start + length
    const tag = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7])
    if (end + 4 > data.length || !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(tag) ||
        (crc32(data.subarray(offset + 4, end)) >>> 0) !== u32(data, end)) reject()
    if (!frame) {
      if (tag !== 'IHDR' || length !== 13) reject()
      frame = dimensions(u32(data, start), u32(data, start + 4))
      depth = data[start + 8]
      color = data[start + 9]
      if (!depths[color]?.includes(depth) || data[start + 10] || data[start + 11] || data[start + 12] > 1) reject()
    } else if (tag === 'PLTE') {
      if (palette || compressed || !length || length % 3 || length > 768 ||
          color === 0 || color === 4 || (color === 3 && length > 3 * 2 ** depth)) reject()
      palette = true
    } else if (tag === 'IDAT') {
      if (ended || (color === 3 && !palette)) reject()
      compressed += length
    } else if (tag === 'IEND') {
      if (length || !compressed || end + 4 !== data.length) reject()
      return frame
    } else {
      if (compressed) ended = true
      if (tag === 'acTL' || tag === 'fcTL' || tag === 'fdAT') reject('Animated PNG previews are unsupported.')
      if (tag[0] <= 'Z') reject()
    }
    offset = end + 4
  }
  reject()
}

// Baseline, extended sequential and progressive JPEG. Segment sizes do
// not include the marker itself. Check every scan through its terminating
// marker, including escaped FF bytes and optional restart markers.
function jpeg(data) {
  if (u16(data, 0) !== 0xffd8) reject()
  let frame, channels, scans = 0
  let offset = 2
  for (let count = 0; count < 8192 && offset < data.length; count++) {
    if (data[offset++] !== 0xff) reject()
    while (data[offset] === 0xff) offset++
    const marker = data[offset++]
    if (marker === 0xd9) {
      if (!scans || offset !== data.length) reject()
      return frame
    }
    if (offset + 2 > data.length) reject()
    const length = u16(data, offset)
    const end = offset + length
    if (length < 2 || end > data.length) reject()
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (frame || length < 11 || data[offset + 2] !== 8) reject()
      channels = data[offset + 7]
      if (![1, 3, 4].includes(channels) || length !== 8 + 3 * channels) reject()
      frame = dimensions(u16(data, offset + 5), u16(data, offset + 3))
    } else if (marker === 0xda) {
      const components = data[offset + 2]
      if (!frame || !components || components > channels || length !== 6 + 2 * components || ++scans > 128) reject()
      offset = end
      while (offset < data.length) {
        if (data[offset] !== 0xff) offset++
        else if (!data[offset + 1] || (data[offset + 1] >= 0xd0 && data[offset + 1] <= 0xd7)) offset += 2
        else break
      }
      if (offset === end) reject()
      continue
    } else if (![0xc4, 0xdb, 0xdd, 0xfe].includes(marker) && (marker < 0xe0 || marker > 0xef)) reject()
    offset = end
  }
  reject()
}

function plainText(bytes) {
  const message = 'Text previews require UTF-8 without NUL characters.'
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { reject(message) }
  const encoded = new TextEncoder().encode(text)
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  if (text.includes('\0') || encoded.length + bom !== bytes.length) reject(message)
  for (let i = 0; i < encoded.length; i++) if (encoded[i] !== bytes[i + bom]) reject(message)
  return text
}

// The caller supplies a file from its current draft or active message
// path. Never read a path, fetch a URL from the file, or cache its bytes.
export async function previewAttachment(session, id, file, signal) {
  if (signal?.aborted) throw signal.reason
  const { name, mime, type, value } = file ?? {}
  if (!validName(name)) reject()
  const limit = previewLimit(mime)
  let bytes
  if (type === 'base64') bytes = inline(value, limit)
  else if (type === 'hash' && typeof session?.previewBytes === 'function' &&
      typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) {
    bytes = await session.previewBytes(id, value, mime, signal)
  } else reject()
  if (signal?.aborted) throw signal.reason
  if (!bytes.length || bytes.length > limit) reject()
  const image = mime.startsWith('image/')
  const text = image ? undefined : plainText(bytes)
  if (type === 'hash') {
    // Chat UI d5bc26d, src/lib/server/files/uploadFile.ts uses File.text()
    // even for binary uploads. This checks the upstream identifier, not a
    // raw binary digest. Malformed UTF-8 bytes can decode to the same text.
    const source = image ? new TextDecoder().decode(bytes) : text
    if (createHash('sha256').update(source).digest('hex') !== value) {
      reject('Attachment does not match its saved hash.')
    }
  }
  const info = { name, mime, size: bytes.length }
  if (!image) return { kind: 'text', ...info, text }
  const frame = mime === 'image/png' ? png(bytes) : jpeg(bytes)
  return { kind: 'image', ...info, ...frame, bytes }
}
