import { build } from 'esbuild'
import { compile, parse } from 'svelte/compiler'
import { parse as javascript } from 'acorn'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Preserve the compiler's whitespace nodes and component insertion anchors.
// Parsing is confined to static compiler literals, never user content.
function template(html) {
  const fragment = parse(html.replaceAll('<!>', '<!--anchor-->'), { modern: true }).fragment
  function encode(node) {
    if (node.type === 'Text') return ['#text', node.data]
    if (node.type === 'Comment') return ['#anchor', '']
    if (node.type !== 'RegularElement') throw new Error('Unsupported template ' + node.type)
    const props = {}
    for (const a of node.attributes) {
      if (node.name === 'input' && a.type === 'Attribute' && a.name === 'type' &&
          a.value.length === 1 && a.value[0].type === 'Text' && ['password', 'text'].includes(a.value[0].data)) {
        props.type = a.value[0].data
        continue
      }
      const image = node.name === 'img' && ['src', 'alt', 'width', 'height', 'fit'].includes(a.name)
      if (a.type !== 'Attribute' || (!image && !['class', 'value', 'disabled', 'aria-label', 'readonly', 'hidden'].includes(a.name))) {
        throw new Error('Unsupported attribute ' + a.name)
      }
      // The compiler emits readonly="" for a static boolean attribute.
      props[a.name] = a.value === true || ['readonly', 'disabled', 'hidden'].includes(a.name)
        ? true : a.value.map(value => value.data).join('')
    }
    return [node.name, props, node.fragment.nodes.map(encode)]
  }
  if (fragment.nodes.length !== 1) throw new Error('Expected a single native root')
  return encode(fragment.nodes[0])
}

function lowerTemplates(code) {
  const program = javascript(code, { ecmaVersion: 'latest', sourceType: 'module' })
  const edits = []
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration') continue
    for (const decl of statement.declarations) {
      const call = decl.init
      if (call?.callee?.object?.name !== '$' || call.callee.property.name !== 'from_html') continue
      const [html] = call.arguments
      if (html.type !== 'TemplateLiteral' || html.expressions.length || call.arguments.length !== 1) {
        throw new Error('Expected a single static HTML literal')
      }
      edits.push([html.start, html.end, JSON.stringify(template(html.quasis[0].value.cooked))])
    }
  }
  for (const [start, end, value] of edits.reverse()) code = code.slice(0, start) + value + code.slice(end)
  return code
}

export async function bundle(entry, outfile, alias = {}, { nativeModule = false } = {}) {
  return build({
    entryPoints: [entry], outfile, alias, bundle: true, target: 'es2022',
    format: nativeModule ? 'esm' : 'iife', external: nativeModule ? ['nona:ffi'] : [],
    platform: 'neutral', conditions: ['production'], metafile: true,
    mainFields: ['module', 'main'], resolveExtensions: ['.svelte', '.js', '.ts'],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'svelte-nona',
      setup(builder) {
        builder.onResolve({ filter: /^svelte\/internal\/client$/ }, args => {
          if (args.importer.endsWith('.svelte')) {
            return { path: fileURLToPath(new URL('./host.js', import.meta.url)) }
          }
        })
        builder.onLoad({ filter: /\.svelte$/ }, async ({ path }) => {
          const source = await readFile(path, 'utf8')
          const result = compile(source, {
            filename: path, generate: 'client', runes: true, discloseVersion: false
          })
          return { contents: lowerTemplates(result.js.code), loader: 'js' }
        })
      }
    }]
  })
}
