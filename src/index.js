import { effect_root, flush } from 'svelte/internal/client'
import { scene } from './scene.js'
import { withScene } from './host.js'

export function mount(gui, Component, options = {}) {
  const { props = {}, ...windowOptions } = options
  const host = scene(gui, windowOptions)
  let pending = false
  let active = false
  function invalidate() {
    if (!active || pending) return
    pending = true
    Promise.resolve().then(() => {
      if (!pending || !active) return
      pending = false
      host.commit()
    })
  }
  const destroy = withScene(invalidate, () =>
    effect_root(() => Component({ type: '#root', parent: host.root }, props)))
  flush()
  active = true
  return host.open(fn => {
    flush(fn)
    pending = false
    host.commit()
  }, () => {
    active = false
    destroy()
  })
}
