import { openPng } from '../src/image.js'

const { execFile } = process.getBuiltinModule('node:child_process')
const { dirname, join } = process.getBuiltinModule('node:path')

function failed() {
  const error = new Error('Cannot display this image. Check the file and the chat-image helper.')
  error.code = 'CHAT_PREVIEW'
  return error
}

// Only validated bytes and viewport coordinates cross the private pipes.
// A pan never fetches the remote file again or reopens the chosen path.
export function imageFrame(image, zoom, x, y, signal) {
  if (signal.aborted) throw signal.reason
  if (!['image/png', 'image/jpeg'].includes(image.mime) ||
      ![zoom, x, y].every(Number.isInteger) || zoom < 1 || zoom > 5 ||
      x < 0 || y < 0 || x > 2 * (zoom - 1) || y > 2 * (zoom - 1)) throw failed()
  return new Promise((resolve, reject) => {
    const file = join(dirname(process.execPath), 'chat-image')
    const stop = () => child.kill()
    const child = execFile(file, [image.mime.slice(6), String(zoom), String(x), String(y)],
      { env: {}, maxBuffer: 36 * 1024 * 1024, timeout: 9000, encoding: 'buffer' },
      (error, bytes) => {
        signal.removeEventListener('abort', stop)
        if (signal.aborted) return reject(signal.reason)
        if (error) return reject(failed())
        try {
          // The helper applies EXIF orientation before producing this PNG.
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          const width = view.getUint32(16)
          const height = view.getUint32(20)
          resolve({ ...openPng(bytes), width, height })
        }
        catch { reject(failed()) }
      })
    signal.addEventListener('abort', stop)
    if (child.stdin) {
      child.stdin.on('error', () => {})
      child.stdin.end(image.bytes)
    }
  })
}
