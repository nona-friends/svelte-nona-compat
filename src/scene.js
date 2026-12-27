const roles = {
  div: 'column', column: 'column', row: 'row', section: 'row',
  table: 'column', tbody: 'column', tr: 'row', td: 'text',
  button: 'button', input: 'entry', p: 'text', text: 'text', span: 'text', '#text': 'text'
}

function label(node) {
  if (node.type === '#text') return node.text
  return node.children.map(label).join('')
}

function properties(node, kind) {
  const p = node.props
  if (kind === 'entry') {
    return { text: p.value ?? '', accessibleName: p['aria-label'] ?? '', width: 'fill', height: 40 }
  }
  if (kind === 'button') {
    return { text: label(node), enabled: !(node.disabled || p.disabled), width: p.width ?? 170, height: 40 }
  }
  if (kind === 'text') {
    const heading = p.class === 'heading'
    return {
      text: label(node), width: p.width ?? 'fill', height: heading ? 38 : 30,
      fontSize: heading ? 21 : 16, lineHeight: heading ? 30 : 24,
      color: heading ? '#124549' : '#203447'
    }
  }
  if (node.type === 'table') {
    return { background: '#edf5f6', padding: 10, radius: 8, align: 'stretch' }
  }
  return { gap: kind === 'row' ? 10 : 6, align: 'stretch', width: 'fill' }
}

// A framework node keeps its Element across commits, including focused entries.
// Bind the callbacks once and read current props whenever the native event fires.
export function scene(gui, options) {
  const { trace, ...windowOptions } = options
  let live = []
  let closed = false
  let opened = false
  let dispatch
  let destroy
  const root = { type: 'column', props: {}, children: [] }
  const win = new gui.Window({
    ...windowOptions,
    onEvent(event) { if (event.type === 'close') unmount() }
  })

  function sync(node, seen) {
    const kind = node.type === 'div' && (node.props.class || '').split(' ').includes('flex') ? 'row' : roles[node.type]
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
        if (child.type === '#anchor' || (child.type === '#text' && !child.text.trim())) continue
        children.push(sync(child, seen))
      }
    }

    if (!node.widget) {
      node.widget = new gui.Element(kind, props, children)
      if (kind === 'button') node.off = node.widget.on('activate', () => {
        if (!closed && node.previous.enabled && node.props.onClick) {
          dispatch(() => node.props.onClick())
        }
      })
      if (kind === 'entry') node.off = node.widget.on('input', event => {
        if (closed) return
        node.previous.text = event.text
        const change = node.props.onChange
        dispatch(() => { if (change) change({ target: { value: event.text } }) })
      })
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
    seen.push(node)
    return node.widget
  }

  function report() {
    console.log('VIEW ' + live.filter(n => n.previous.text).map(n => n.previous.text).join('|'))
    for (const n of live) {
      if (n.kind !== 'button' && n.kind !== 'entry') continue
      const b = n.widget.bounds
      console.log('CONTROL ' + Math.round(b.x + b.width / 2) + ' ' +
        Math.round(b.y + b.height / 2) + ' ' + n.kind + ' ' + n.previous.text)
    }
  }

  function commit() {
    if (closed) return
    const seen = []
    sync(root, seen)
    for (const old of live) {
      if (seen.includes(old)) continue
      if (old.off) old.off()
      old.widget.dispose()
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
      for (const n of live) if (n.off) n.off()
      live = []
      win.dispose()
      if (trace) console.log('CLOSED')
    }
  }

  function open(run, teardown) {
    dispatch = run
    destroy = teardown
    commit()
    win.setRoot(root.widget).open()
    opened = true
    if (trace) {
      report()
      console.log('READY')
    }
    return { unmount }
  }

  return { root, commit, open }
}
