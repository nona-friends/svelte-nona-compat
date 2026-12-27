import { mount } from './src/index.js'
import App from './client/App'
import { check } from './client/check.js'

let win
let disposals = 0
let active = 0
function assert(ok, message) {
  if (!ok) throw new Error(message)
}

class Element {
  constructor(kind, props, children) {
    this.kind = kind
    this.props = props
    this.children = children
    this.listener = null
    this.disposed = false
    active++
  }
  on(event, fn) {
    assert(event === (this.kind === 'button' ? 'activate' : 'input'), 'Wrong event')
    this.listener = fn
    return () => { this.listener = null }
  }
  update(patch) {
    assert(!this.disposed, 'Updated disposed widget')
    this.props = { ...this.props, ...patch }
  }
  setChildren(children) {
    assert(!this.disposed, 'Reattached disposed widget')
    this.children = children
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    assert(!this.listener, 'Listener still attached')
    for (const child of this.children) child.dispose()
    active--
  }
}
class Window {
  constructor(options) { this.close = options.onEvent; win = this }
  setRoot(root) { this.root = root; return this }
  open() { this.opened = true }
  dispose() { this.root.dispose(); disposals++ }
}

function visible() {
  const nodes = []
  function visit(node) {
    assert(!node.disposed, 'Disposed widget in live tree')
    nodes.push(node)
    for (const child of node.children) visit(child)
  }
  visit(win.root)
  return nodes
}
function view() { return visible().map(w => w.props.text || '').join('|') }
function button(label) {
  const buttons = visible().filter(w => w.kind === 'button' && w.props.text.includes(label))
  const exact = buttons.find(w => w.props.text === label)
  if (exact) return exact
  assert(buttons.length === 1, 'Missing or ambiguous button ' + label + ' in ' + view())
  return buttons[0]
}

const app = mount({ Window, Element }, App)
assert(win.opened, 'Window never opened')
const editor = visible().find(w => w.kind === 'entry')
assert(editor, 'Missing editor')
assert(editor.props.accessibleName === 'Alternative reply', 'Missing native input name')
check({
  disabled: name => assert(button(name).props.enabled === false, 'Unexpectedly enabled ' + name),
  expect: text => assert(view().includes(text), 'Missing ' + text + ' in ' + view()),
  missing: text => assert(!view().includes(text), 'Unexpected ' + text + ' in ' + view()),
  click(label) {
    const w = button(label)
    assert(w.props.enabled, 'Disabled ' + label)
    w.listener()
  },
  input(value) {
    assert(editor === visible().find(w => w.kind === 'entry'), 'Editor replaced')
    editor.props.text = value
    editor.listener({ text: value })
  }
})
assert(visible().includes(editor), 'Lost editor')
win.close({ type: 'close' })
app.unmount()
assert(disposals === 1 && active === 0, 'Teardown leaked widgets')
console.log('PASS client interactions and teardown')
