import { mount } from './src/index.js'
import { registerImage, retainImage } from './src/image-source.js'
import App from './client/App'
import Deferred from './tests/Deferred.svelte'
import Image from './tests/Image.svelte'
import Password from './tests/Password.svelte'
import { check } from './client/check.js'
import { caption, chunk, chunkSize } from './client/display.js'

let win
let disposals = 0
let active = 0
function assert(ok, message) {
  if (!ok) throw new Error(message)
}

class Element {
  constructor(kind, props, children) {
    this.kind = kind
    this.bounds = { x: 0, y: 0, width: 80, height: 40 }
    this.props = props
    this.children = children
    this.listener = null
    this.disposed = false
    active++
  }
  on(event, fn) {
    if (event === 'focus') {
      assert(['entry', 'password'].includes(this.kind) || this.props.editable, 'Unexpected editor focus listener')
      this.focusListener = fn
      return () => { this.focusListener = null }
    }
    assert(event === (this.kind === 'button' ? 'activate' : 'input'), 'Wrong event')
    this.listener = fn
    return () => { this.listener = null }
  }
  focus() {
    assert(visible().includes(this) && this.props.enabled, 'Cannot focus detached or disabled editor')
    win.focused = this
    this.focusListener()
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
    assert(!this.listener && !this.focusListener, 'Listener still attached')
    if (win.focused === this) win.focused = null
    for (const child of this.children) child.dispose()
    active--
  }
}
class Window {
  constructor(options) { this.close = options.onEvent; win = this }
  setRoot(root) { this.root = root; return this }
  open() { this.opened = true }
  addShortcut(keyval, modifiers, fn) {
    assert(!this.escape && keyval === 0xff1b && !modifiers, 'Unexpected shortcut')
    this.escape = () => fn({ type: 'shortcut', keyval, modifiers })
    return () => { this.escape = null }
  }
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

function checkImages() {
  const closed = []
  const first = registerImage('/proc/self/fd/10', () => closed.push(10))
  const second = registerImage('/proc/self/fd/11', () => closed.push(11))
  const current = () => visible().find(w => w.kind === 'image')
  const preview = mount({ Window, Element }, Image, {
    trace: true, props: ({ addShortcut }) => ({ first: first.src, second: second.src, addShortcut })
  })
  const widget = current()
  assert(widget?.props.src === '/proc/self/fd/10' && widget.props.role === 'img' &&
    widget.props.accessibleName === 'Sunrise' && widget.props.imageFit === 'contain' &&
    widget.props.width === 'fill' && widget.props.height === 180, 'Missing accessible image')
  first.dispose()
  first.dispose()
  assert(!closed.length, 'Still-visible PNG released before commit')
  button('Next image').listener()
  assert(current() === widget && widget.props.src === '/proc/self/fd/11' &&
    widget.props.height === 240 && widget.props.accessibleName === 'Sunset' &&
    closed.join() === '10', 'Replacing the image lost the widget or leaked its old PNG')
  button('Toggle image').listener()
  assert(!current() && widget.disposed && closed.length === 1, 'Hidden image was not detached')
  button('Toggle image').listener()
  const restored = current()
  assert(restored !== widget && restored?.props.src === '/proc/self/fd/11', 'Image not restored')
  const escape = win.escape
  escape()
  assert(!current() && restored.disposed, 'Empty image source still occupies space')
  button('Next image').listener()
  second.dispose()
  preview.unmount()
  assert(!win.escape, 'Shortcut remained registered')
  escape()
  assert(closed.join() === '10,11' && active === 0, 'Image teardown leaked widgets or descriptors')
  const reused = registerImage('/proc/self/fd/10', () => closed.push(10))
  for (const src of [first.src, '/proc/self/fd/10', '/tmp/untrusted.png', 'https://example.com/image.png']) {
    let rejected = false
    try { retainImage(src) } catch { rejected = true }
    assert(rejected, 'Unexpected external or stale image source')
  }
  reused.dispose()
}

const long = 'a'.repeat(chunkSize - 1) + '🐝' + 'b'.repeat(chunkSize - 2) + '🌳'
assert(chunk(long, 0) + chunk(long, 1) + chunk(long, 2) === long, 'Split Unicode message')
assert(chunk(long, 1).startsWith('🐝') && chunk(long, 2) === '🌳', 'Lost emoji at page boundary')
assert(caption('\0\udfff\ud800\n') === '��� ', 'Malformed text reached the GUI')
assert(caption(long).length <= 256, 'Oversized label')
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
let cleaned = 0
const deferred = mount({ Window, Element }, Deferred, {
  props: { title: 'Before', onDispose: () => { cleaned++ } }
})
assert(view().includes('Before'), 'Initial props not applied')
const output = visible().find(w => w.kind === 'textview')
assert(output && !output.props.editable && !output.listener, 'Read-only transcript is editable')
assert(!button('Unavailable').props.enabled, 'Static disabled attribute lost')
const workspace = win.root.children[0]
const baseline = active
const draft = visible().find(w => w.kind === 'entry')
draft.focus()
draft.props.text = 'Editing'
draft.listener({ text: 'Editing' })
assert(output.props.text === 'Editing' && win.focused === draft, 'Lost entry focus or input')
const lateInput = draft.listener
const lateClick = button('Settings').listener
button('Settings').listener()
assert(workspace.children.length === 1 && workspace.children[0].props.height === 'fill', 'Hidden panel affects layout')
assert(draft.disposed && output.disposed && !view().includes('Never visible'), 'Hidden controls still live')
const prompt = visible().find(w => w.kind === 'textview')
assert(prompt.props.text === 'Editing' && prompt.props.editable, 'Hidden panel missed edit')
prompt.focus()
prompt.props.text = 'Changed'
prompt.listener({ text: 'Changed' })
button('Back').listener()
lateInput({ text: 'Stale' })
lateClick()
const restored = visible().find(w => w.kind === 'entry')
assert(restored && restored !== draft && restored.props.text === 'Changed' && win.focused === restored,
  'Failed to restore editor state or ignored a new binding')
assert(!button('Unavailable').props.enabled && active === baseline, 'Lost props or leaked hidden controls')
button('Settings').listener()
assert(win.focused === visible().find(w => w.kind === 'textview'), 'Lost textarea focus')
button('Back').listener()
assert(active === baseline, 'Repeated panel switch leaked widgets')
button('Load').listener()
assert(view().includes('Loading'), 'No synchronous loading state')
setTimeout(() => {
  assert(view().includes('Received'), 'Async update needs another input')
  button('Load').listener()
  deferred.unmount()
  setTimeout(() => {
    assert(disposals === 2 && active === 0 && cleaned === 1, 'Late update revived closed scene')
    const lines = []
    const log = console.log
    try {
      console.log = line => lines.push(line)
      const privateApp = mount({ Window, Element }, Password, { trace: true })
      const field = visible().find(w => w.kind === 'password')
      assert(field?.props.text === 'dummy-initial', 'Password lost its initial value')
      field.focus()
      button('Clear field').listener()
      assert(field.props.text === '' && view().includes('Empty'), 'Password did not clear')
      field.props.text = 'dummy-edit'
      field.listener({ text: field.props.text })
      assert(view().includes('Filled') && field === win.focused, 'Password input lost focus or value')
      privateApp.unmount()
    } finally { console.log = log }
    assert(lines.some(line => line.includes('entry Private field')), 'Missing accessible field name')
    assert(!lines.some(line => line.includes('dummy-')), 'Password in native trace')
    assert(disposals === 3 && active === 0, 'Password widget leaked')
    try {
      console.log = line => lines.push(line)
      checkImages()
    } finally { console.log = log }
    assert(lines.some(line => line.includes('image Sunset')), 'Missing accessible image trace')
    assert(!lines.some(line => line.includes('/proc/self/fd/')), 'Image path in native trace')
    assert(disposals === 4 && active === 0, 'Image window leaked')
    console.log('PASS client interactions and teardown')
  }, 0)
}, 0)
