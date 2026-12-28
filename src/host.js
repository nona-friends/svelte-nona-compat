import { template_effect as templateEffect } from 'svelte/internal/client'
export {
  push, pop, get, set, state, proxy, derived, prop, user_effect, update, update_pre, clsx
} from 'svelte/internal/client'

// A compiled component registers its effects synchronously during construction.
// Capture the owning window once. A later signal write may come from a timer or
// stream outside native dispatch, including while another window is mounted.
let current
export function withScene(invalidate, createComponent) {
  const parent = current
  current = invalidate
  try { return createComponent() }
  finally { current = parent }
}
export function template_effect(render, ...dependencies) {
  const invalidate = current
  if (!invalidate) throw new Error('Mount the component with svelte-nona-compat')
  return templateEffect((...values) => {
    render(...values)
    invalidate()
  }, ...dependencies)
}

// The Svelte compiler emits DOM traversal operations. Apply them to a small
// native tree instead. Only the checked single-root template subset is exposed.
function create(spec, parent) {
  const [type, value, children] = spec
  const node = { type, parent, props: {}, children: [] }
  if (type === '#text') node.text = value
  if (children) {
    node.props = { ...value }
    node.children = children.map(child => create(child, node))
  }
  return node
}
export function from_html(spec) {
  if (!Array.isArray(spec)) throw new Error('Expected a compiled Nona template')
  return () => create(spec, null)
}
export function child(node) { return node.children[0] }
export function sibling(node, count = 1) {
  const list = node.parent.children
  return list[list.indexOf(node) + count]
}
export function append(anchor, node) {
  const parent = anchor.parent
  node.parent = parent
  if (anchor.type === '#root') parent.children.push(node)
  else parent.children.splice(parent.children.indexOf(anchor), 0, node)
}
export function set_text(node, value) { node.text = String(value ?? '') }
export function set_value(node, value) { node.props.value = value }
export function set_class(node, flags, value) { node.props.class = value }
export function set_attribute(node, name, value) {
  if (node.type === 'img' && ['src', 'alt', 'width', 'height', 'fit'].includes(name)) {
    node.props[name] = value
    return
  }
  if (name !== 'hidden') throw new Error('Unsupported dynamic attribute ' + name)
  node.props.hidden = value != null && value !== false
}

export function delegated(event, node, fn) {
  if (event === 'click') node.props.onClick = fn
  else if (event === 'input') node.props.onChange = fn
  else throw new Error('Unsupported event ' + event)
}

// Native controls are bound individually. There is no hydration or document.
export function reset() {}
export function next() {}
export function delegate() {}
export function remove_input_defaults() {}
export function remove_textarea_child() {}
