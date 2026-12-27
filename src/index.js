import { effect_root, flush } from 'svelte/internal/client'
import { scene } from './scene.js'
import { withScene } from './host.js'

export function mount(gui, Component, options = {}) {
  const { props = {}, ...windowOptions } = options
  const host = scene(gui, windowOptions)
  const componentProps = typeof props === 'function'
    ? props({ chooseFile: host.chooseFile, chooseFolder: host.chooseFolder, addShortcut: host.addShortcut }) : props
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
    effect_root(() => Component({ type: '#root', parent: host.root }, componentProps)))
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
