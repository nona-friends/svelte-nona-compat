import { effect_root, flush } from 'svelte/internal/client'
import { scene } from './scene.js'

export function mount(gui, Component, options = {}) {
  const host = scene(gui, options)
  const destroy = effect_root(() => Component({ type: '#root', parent: host.root }, {}))
  flush()
  return host.open(fn => {
    flush(fn)
    host.commit()
  }, destroy)
}
