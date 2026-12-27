// Linux-only entry point. Keep nona:ffi out of the standard renderer bundle.
import { define } from 'nona:ffi'
import { registerImage } from './image-source.js'

const create = define('libc.so.6', 'mkostemp', 'i32(buf,i32)')
const unlink = define('libc.so.6', 'unlink', 'i32(buf)')
const close = define('libc.so.6', 'close', 'i32(i32)')
const write = define('libc.so.6', 'write', 'i64(i32,buf,u64)')
const decode = define('libcairo.so.2', 'cairo_image_surface_create_from_png', 'ptr(str)')
const status = define('libcairo.so.2', 'cairo_surface_status', 'i32(ptr)')
const destroy = define('libcairo.so.2', 'cairo_surface_destroy', 'void(ptr)')
const header = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]

// Bound the encoded and decoded sizes *before* invoking Cairo. Include the
// length and type of the first IHDR chunk in the signature check.
function checkPng(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33 || bytes.length > 36 * 1024 * 1024 ||
      !header.every((value, index) => bytes[index] === value)) throw new TypeError('Expected a bounded PNG')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024) {
    throw new RangeError('PNG dimensions outside the preview limits')
  }
}

// The source is never a caller-provided filename. mkostemp creates an exclusive
// 0600 file on tmpfs. Remove the name *before* writing the first byte. Cairo
// opens the still-live descriptor afresh during each native scene repaint.
export function openPng(bytes) {
  checkPng(bytes)
  const name = new TextEncoder().encode('/dev/shm/nona-XXXXXX\0')
  const fd = create(name, 0x80000) // O_CLOEXEC
  if (fd < 0) throw new Error('Cannot allocate a private image')
  try {
    if (unlink(name) !== 0) throw new Error('Cannot unlink the temporary image')
    // mkostemp returns an OS descriptor. Nona's node:fs understands only
    // descriptors registered by its own filesystem implementation.
    for (let at = 0; at < bytes.length;) {
      const n = write(fd, bytes.subarray(at), bytes.length - at)
      if (n <= 0) throw new Error('Cannot write the image')
      at += n
    }
    const src = '/proc/self/fd/' + fd
    // Do not allow a malformed payload to fail a later unrelated scene update.
    const surface = decode(src)
    if (!surface) throw new Error('Cannot open the PNG')
    try {
      if (status(surface) !== 0) throw new Error('Cannot decode the PNG')
    } finally { destroy(surface) }
    return registerImage(src, () => close(fd))
  } catch (error) {
    close(fd)
    throw error
  }
}
