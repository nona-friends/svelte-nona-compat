import { retainImage } from './image-source.js'

const roles = {
  div: 'column', column: 'column', row: 'row', section: 'row',
  table: 'column', tbody: 'column', tr: 'row', td: 'text', textarea: 'textview',
  button: 'button', input: 'entry', img: 'image', p: 'text', text: 'text', span: 'text', '#text': 'text'
}

function label(node) {
  if (node.props.hidden) return ''
  if (node.type === '#text') return node.text
  return node.children.map(label).join('')
}

function imageSize(value) {
  if (value == null || value === 'fill') return 'fill'
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
  if (!Number.isInteger(value) || value < 1 || value > 1048576) {
    throw new RangeError('Expected a positive image dimension or fill')
  }
  return value
}

function properties(node, kind) {
  const p = node.props
  if (kind === 'image') {
    return {
      src: p.src, role: 'img', accessibleName: p.alt ?? p['aria-label'] ?? '',
      width: imageSize(p.width), height: imageSize(p.height), imageFit: p.fit ?? 'contain'
    }
  }
  if (kind === 'entry' || kind === 'password' || kind === 'textview') {
    const field = { text: p.value ?? '', accessibleName: p['aria-label'] ?? '',
      width: 'fill', height: 40, enabled: !(node.disabled || p.disabled) }
    if (kind !== 'textview') return field
    return { ...field, editable: !p.readonly, wrap: true, height: p.readonly ? 'fill' : 72 }
  }
  if (kind === 'button') {
    return { text: label(node), enabled: !(node.disabled || p.disabled),
      width: p.class === 'compact' ? 124 : 156, height: 38 }
  }
  if (kind === 'text') {
    const heading = p.class === 'heading'
    const hint = p.class === 'hint'
    return {
      text: label(node), width: p.width ?? 'fill', height: heading ? 36 : hint ? 22 : 26,
      fontSize: heading ? 21 : hint ? 14 : 16, lineHeight: heading ? 30 : hint ? 20 : 24,
      color: heading ? '#124549' : hint ? '#486878' : '#203447'
    }
  }
  if (node.type === 'table') {
    return { background: '#edf5f6', padding: 10, radius: 8, align: 'stretch' }
  }
  // Element.update merges a patch. Reset every class-dependent property
  // explicitly when a toolbar or a filling workspace becomes a plain box.
  const toolbar = p.class === 'toolbar'
  return {
    gap: kind === 'row' ? 10 : 6, align: 'stretch', width: 'fill',
    height: p.class === 'workspace' ? 'fill' : 'auto',
    background: toolbar ? '#edf5f6' : '#00000000', radius: toolbar ? 8 : 0, padding: toolbar ? 8 : 0
  }
}

// A framework node keeps its Element across commits, including focused entries.
// Bind the callbacks once and read current props whenever the native event fires.
export function scene(gui, options, destroy) {
  const { trace, ...windowOptions } = options
  let live = []
  let closed = false
  let attached = false
  let opened = false
  let dispatch
  const root = { type: 'column', props: {}, children: [] }
  const win = new gui.Window({
    ...windowOptions,
    onEvent(event) { if (event.type === 'close') unmount() }
  })

  // Element.kind is immutable. A div gaining or losing the flex class
  // needs a new container. Attach it first so it has the same window
  // owner as the children we transfer, including focused editors.
  function replaceBox(node, kind, props, children) {
    const parent = node.parent
    const old = node.widget
    const next = new gui.Element(kind, props, [])
    const siblings = parent.last.map(child => child === old ? next : child)
    try {
      parent.widget.setChildren(siblings)
      old.setChildren([])
      next.setChildren(children)
    } catch (error) {
      parent.widget.setChildren(parent.last)
      old.setChildren(node.last)
      next.dispose()
      throw error
    }
    parent.last = siblings
    node.widget = next
    old.dispose()
  }

  function sync(node, seen) {
    const kind = node.type === 'input' && node.props.type === 'password' ? 'password' :
      node.type === 'div' && (node.props.class || '').split(' ').includes('flex') ? 'row' : roles[node.type]
    if (typeof kind !== 'string') throw new Error('Unsupported element ' + node.type)
    const props = properties(node, kind)
    if (node === root) {
      props.padding = 20
      props.background = '#ffffff'
      props.height = 'fill'
    }
    const children = []
    if (kind === 'column' || kind === 'row') {
      for (const child of node.children) {
        if (child.props.hidden || child.type === '#anchor' || (child.type === '#text' && !child.text.trim())) continue
        if (child.type === 'img' && (child.props.src == null || child.props.src === '')) continue
        children.push(sync(child, seen))
      }
    }

    // Track the node before registering listeners. A failed initial render
    // must release even those leaves whose parent was never constructed.
    seen.push(node)
    if (kind === 'image' && props.src !== node.previous?.src) {
      const image = retainImage(props.src)
      try {
        const nativeProps = { ...props, src: image.path }
        if (node.widget) node.widget.update(nativeProps)
        else node.widget = new gui.Element(kind, nativeProps, children)
      } catch (error) {
        image.release()
        throw error
      }
      if (node.off) node.off()
      node.off = image.release
    } else if (!node.widget) {
      const widget = new gui.Element(kind, props, children)
      node.widget = widget
      if (kind === 'button') node.off = widget.on('activate', () => {
        if (!closed && node.widget === widget && node.previous.enabled && node.props.onClick) {
          dispatch(() => node.props.onClick())
        }
      })
      if (kind === 'entry' || kind === 'password' || (kind === 'textview' && props.editable)) {
        const stopInput = widget.on('input', event => {
          if (closed || node.widget !== widget || !node.previous.enabled) return
          node.previous.text = event.text
          const change = node.props.onChange
          dispatch(() => { if (change) change({ target: { value: event.text } }) })
        })
        node.off = stopInput
        // Remember the last editor of each switchable panel. Keep references
        // to framework nodes only, as native descendants are disposed on hide.
        const stopFocus = widget.on('focus', () => {
          if (closed || node.widget !== widget) return
          for (let panel = node; panel; panel = panel.parent) {
            if (Object.hasOwn(panel.props, 'hidden')) panel.lastEditor = node
          }
        })
        node.off = () => { stopInput(); stopFocus() }
      }
    } else if (node.kind !== kind) {
      replaceBox(node, kind, props, children)
    } else {
      const patch = {}
      for (const key of Object.keys(props)) {
        if (props[key] !== node.previous[key]) patch[key] = props[key]
      }
      if (Object.keys(patch).length) node.widget.update(patch)
      if (children.length !== node.last.length || children.some((c, i) => c !== node.last[i])) {
        node.widget.setChildren(children)
      }
    }
    node.previous = props
    node.last = children
    node.kind = kind
    return node.widget
  }

  function report() {
    const line = text => text.replace(/[\r\n]/g, ' ')
    console.log('VIEW ' + live.filter(n => n.kind !== 'password' && n.previous.text).map(n => line(n.previous.text)).join('|'))
    for (const n of live) {
      const field = n.kind === 'entry' || n.kind === 'password' || (n.kind === 'textview' && n.previous.editable)
      if (n.kind !== 'button' && !field && n.kind !== 'textview' && n.kind !== 'image') continue
      const b = n.widget.bounds
      console.log('CONTROL ' + Math.round(b.x + b.width / 2) + ' ' +
        Math.round(b.y + b.height / 2) + ' ' +
        (n.kind === 'button' ? 'button ' + line(n.previous.text) :
          (field ? 'entry ' : n.kind + ' ') + line(n.previous.accessibleName)))
    }
  }

  function commit() {
    if (closed) return
    const seen = []
    sync(root, seen)
    // setChildren already detached the hidden branches. Nona disposes a
    // subtree recursively, so remove listeners first and release each root
    // just once. Later reveals rebuild the widgets with current Svelte props.
    const removed = new Set(live.filter(node => !seen.includes(node)))
    for (const old of removed) {
      if (old.off) old.off()
      old.off = null
    }
    for (const old of removed) {
      if (!removed.has(old.parent)) old.widget.dispose()
      old.widget = old.previous = old.last = null
    }
    if (opened) {
      for (const panel of seen) {
        const editor = panel.lastEditor
        if (editor && !live.includes(panel) && seen.includes(editor) && editor.previous.enabled) {
          editor.widget.focus()
          break
        }
      }
    }
    live = seen
    if (opened && trace) report()
  }

  function unmount() {
    if (closed) return
    closed = true
    try {
      destroy()
    } finally {
      try {
        for (const n of live) if (n.off) n.off()
        // Until setRoot succeeds the window owns none of these elements.
        // Dispose each unattached root once. Nona recurses into its children.
        if (!attached) {
          for (const n of live) if (n.widget && !n.parent?.widget) n.widget.dispose()
        }
      } finally {
        live = []
        win.dispose()
        if (opened && trace) console.log('CLOSED')
      }
    }
  }

  function open(run) {
    dispatch = run
    sync(root, live)
    win.setRoot(root.widget)
    attached = true
    win.open()
    opened = true
    if (trace) {
      report()
      console.log('READY')
    }
    return { unmount }
  }

  function chooseFile(options) {
    if (!opened || closed) throw new Error('File selection requires an open window')
    return win.chooseFile(options)
  }
  function chooseFolder(options) {
    if (!opened || closed) throw new Error('Folder selection requires an open window')
    return win.chooseFolder(options)
  }
  // A component's first $effect may run before open(). Nona installs those
  // shortcuts when opening the window and returns a synchronous cleanup.
  function addShortcut(keyval, modifiers, callback) {
    if (closed || typeof callback !== 'function') throw new TypeError('Invalid shortcut')
    return win.addShortcut(keyval, modifiers, event => {
      if (opened && !closed) dispatch(() => callback(event))
    })
  }
  return { root, commit, open, unmount, chooseFile, chooseFolder, addShortcut }
}
