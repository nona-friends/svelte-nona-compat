import { TEXT_MIME_ALLOWLIST, IMAGE_MIME_ALLOWLIST_DEFAULT } from './upstream/src/lib/constants/mime.ts'

const fs = process.getBuiltinModule('node:fs')
const { basename, extname, isAbsolute } = process.getBuiltinModule('node:path')
const { Buffer } = process.getBuiltinModule('node:buffer')
const types = new Map([
  ['.txt', 'text/plain'], ['.md', 'text/markdown'], ['.json', 'application/json'],
  ['.csv', 'text/csv'], ['.xml', 'application/xml'], ['.log', 'text/plain'],
  ['.py', 'text/x-python'], ['.js', 'text/javascript'], ['.ts', 'text/plain'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg']
])
const maxBytes = 1024 * 1024
export const maxFiles = 5

// A file name becomes part of a quoted multipart header and is split by
// Chat UI at a semicolon. Treat server-supplied names as untrusted too.
export function validName(name) {
  return typeof name === 'string' && name.trim() && name !== '.' && name !== '..' &&
    name.isWellFormed() && !/[/\\;%"<>\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(name) &&
    Buffer.byteLength(name) <= 220
}
function allowed(mime) {
  return typeof mime === 'string' && (/^text\/[a-z0-9.+_-]{1,64}$/.test(mime) && TEXT_MIME_ALLOWLIST.includes('text/*') ||
    TEXT_MIME_ALLOWLIST.includes(mime) || IMAGE_MIME_ALLOWLIST_DEFAULT.includes(mime))
}
export function reusable(files) {
  return files == null || (Array.isArray(files) && files.length <= maxFiles && files.every(f =>
    f?.type === 'hash' && validName(f.name) && allowed(f.mime) &&
    typeof f.value === 'string' && /^[a-f0-9]{64}$/.test(f.value)))
}

function reject(reason) {
  const error = new Error(reason)
  error.code = 'CHAT_ATTACHMENT'
  throw error
}

function supports(model, mime) {
  const list = model?.multimodalAcceptedMimetypes
  return model?.multimodal === true && (!list?.length ||
    (Array.isArray(list) && (list.includes(mime) || list.includes('image/*'))))
}

export function fitsModel(files, model) {
  return files.every(f => !f.mime.startsWith('image/') || supports(model, f.mime))
}

// Snapshot only a regular file chosen by the user. Never keep or re-open its
// path from a draft, server response or retry.
export function snapshot(path, model) {
  if (!isAbsolute(path)) reject('Choose a local file.')
  const name = basename(path)
  if (!validName(name)) reject('Rename the file before attaching it.')
  const mime = types.get(extname(name).toLowerCase())
  if (!allowed(mime)) reject('Choose a supported text document or a PNG or JPEG image.')
  const image = mime.startsWith('image/')
  if (image && !supports(model, mime)) reject('This model does not advertise support for that image type.')
  const before = fs.lstatSync(path)
  if (!before.isFile() || !before.size || before.size > maxBytes) reject('Choose a nonempty regular file up to 1 MiB.')
  const bytes = Buffer.from(fs.readFileSync(path))
  const after = fs.lstatSync(path)
  if (!after.isFile() || bytes.length !== before.size || before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || before.dev !== after.dev) {
    reject('The file changed while reading. Select it again.')
  }
  if (image) {
    const prefix = mime === 'image/png' ? '89504e470d0a1a0a' : 'ffd8ff'
    if (bytes.subarray(0, prefix.length / 2).toString('hex') !== prefix) reject('Invalid image signature.')
  } else {
    const text = bytes.toString('utf8')
    if (text.includes('\0') || Buffer.from(text).toString('base64') !== bytes.toString('base64')) {
      reject('Text attachments must be UTF-8 without NUL characters.')
    }
  }
  return { type: 'base64', value: bytes.toString('base64'), name, mime }
}

export function fileParts(files, boundary, editing) {
  if (!Array.isArray(files) || files.length > maxFiles) reject('Too many attachments.')
  let parts = ''
  for (const file of files) {
    if (file?.type === 'hash') {
      if (!editing || !reusable([file])) reject('Invalid saved attachment.')
    } else if (file?.type !== 'base64' || !validName(file.name) || !allowed(file.mime) ||
      typeof file.value !== 'string' || file.value.length > Math.ceil(maxBytes / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(file.value) || file.value.length % 4) {
      reject('Invalid attachment.')
    }
    parts += '--' + boundary + '\r\nContent-Disposition: form-data; name="files"; filename="' +
      file.type + ';' + file.name + '"\r\nContent-Type: ' + file.mime + '\r\n\r\n' + file.value + '\r\n'
  }
  return parts
}
