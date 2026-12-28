import { effect_root, flush } from 'svelte/internal/client'
import { scene } from './scene.js'
import { withScene } from './host.js'

export function mount(gui, Component, options = {}) {
  const { props = {}, ...windowOptions } = options
  let pending = false
  let active = false
  let destroy
  const host = scene(gui, windowOptions, () => {
    active = false
    destroy?.()
  })
  function invalidate() {
    if (!active || pending) return
    pending = true
    Promise.resolve().then(() => {
      if (!pending || !active) return
      pending = false
      host.commit()
    })
  }
  try {
    const componentProps = typeof props === 'function'
      ? props({ chooseFile: host.chooseFile, chooseFolder: host.chooseFolder, addShortcut: host.addShortcut }) : props
    destroy = withScene(invalidate, () =>
      effect_root(() => Component({ type: '#root', parent: host.root }, componentProps)))
    flush()
    active = true
    return host.open(fn => {
      flush(fn)
      pending = false
      host.commit()
    })
  } catch (error) {
    // The caller has no unmount handle if any stage of construction failed.
    try { host.unmount() } catch { /* Preserve the original mount error. */ }
    throw error
  }
}
