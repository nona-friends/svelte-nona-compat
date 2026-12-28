// Keep ownership separate from the FFI module. The caller can dispose a
// preview while Svelte is scheduling its next commit, but a redraw of the
// *current* scene (even an unrelated text update) still needs its PNG.
const sources = new Map()

export function registerImage(path, close) {
  // A freed descriptor number can be reused immediately. Never allow an
  // obsolete source to display a different picture through that same path.
  const src = 'nona:png/' + process.getBuiltinModule('node:crypto').randomUUID()
  let owners = 1
  let disposed = false
  function release() {
    if (--owners === 0) {
      sources.delete(src)
      close()
    }
  }
  sources.set(src, () => {
    if (disposed) throw new Error('Image has been disposed')
    owners++
    return { path, release }
  })
  return {
    src,
    dispose() {
      if (disposed) return
      disposed = true
      release()
    }
  }
}

export function retainImage(src) {
  const retain = sources.get(src)
  if (!retain) throw new Error('Expected a live image from openPng')
  return retain()
}
