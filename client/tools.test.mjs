import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createClient } from './api.js'
import { serverCatalog, supportsTools } from './tools.js'

const weather = {
  id: 'base-Weather', name: 'Weather', type: 'base',
  url: 'https://weather.example/mcp', isLocked: false
}
const local = {
  id: 'base-Notes', name: 'Notes', type: 'base',
  url: 'http://127.0.0.1:8800/mcp', isLocked: false
}
const custom = { ...weather, type: 'custom', id: crypto.randomUUID() }
const credentials = [{ key: 'Authorization', value: 'private-header' }]
assert.deepEqual(serverCatalog([custom]), [custom])
for (const url of ['http://localhost:8080/mcp', 'http://[::1]/mcp', 'http://192.168.1.5/mcp']) {
  assert.equal(serverCatalog([{ ...local, url }]).length, 1)
}
const unsafe = ['https://user:secret@example.com', 'https://example.com/mcp?token=value',
  'https://example.com/mcp#value', 'https://example.com/\nheader', '/relative', 'file:///tmp/x',
  'http://example.com/mcp', 'http://127.example.org', 'http://169.254.1.2/mcp']
for (const change of [
  ...unsafe.map(url => ({ url })), { id: '' }, { name: 'a\rb' }, { type: 'unknown' },
  { name: 'a'.repeat(257) }, { name: '\ud800' }, { headers: credentials }, { env: credentials },
  { oauth: { connectionId: 'private' } }, { authRequired: true }, { isLocked: true }
]) assert.deepEqual(serverCatalog([{ ...weather, ...change }]), [])
for (const invalid of [
  { json: [weather] }, Array(101).fill(weather), [weather, custom], [weather, { ...local, id: weather.id }],
  [weather, { ...weather, id: 'other', url: weather.url + '?mode=private' }]
]) assert.throws(() => serverCatalog(invalid), { code: 'CHAT_TOOLS' })

const chat = '0123456789abcdef01234567'
const parent = crypto.randomUUID()
const model = { id: 'org/model', supportsTools: true }
const overrides = { [model.id]: false, 'org/other': true }
const call = { name: 'weather', parameters: {} }
const uuid = crypto.randomUUID()
const tool = { type: 'tool', uuid }
const events = [
  { ...tool, subtype: 'call', call }, { ...tool, subtype: 'eta', eta: 3 },
  { ...tool, subtype: 'progress', progress: 1, total: 2 },
  { ...tool, subtype: 'result', result: { status: 'success', call, outputs: [{ text: 'Sunny' }] } },
  { ...tool, uuid: crypto.randomUUID(), subtype: 'error', message: 'Unavailable' },
  { type: 'finalAnswer', text: 'Sunny', interrupted: false }
]
const requests = []
const sent = []
let catalog = [{ ...weather, tools: [{ name: 'unused' }] }, local]
let settings = { toolsOverrides: overrides, customPrompts: { private: 'private-token' } }
let failure
async function serve(req, res) {
  requests.push(req.method + ' ' + req.url)
  const json = data => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  if (req.headers.cookie === 'session=expired') {
    res.writeHead(401)
    return res.end('private error detail')
  }
  assert.equal(req.headers.cookie, 'session=guest')
  assert.equal(req.headers.authorization, undefined)
  if (req.method === 'GET') {
    if (req.url === '/chat/api/mcp/servers') return json(catalog)
    if (req.url === '/chat/api/v2/user/settings') return json({ json: settings })
    assert.equal(req.url, '/chat/api/v2/models')
    return json({ json: [model] })
  }
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/chat/conversation/' + chat)
  assert.equal(req.headers.origin, origin)
  const parts = []
  for await (const part of req) parts.push(part)
  const form = await new Response(Buffer.concat(parts), {
    headers: { 'Content-Type': req.headers['content-type'] }
  }).formData()
  assert.deepEqual([...form.keys()], ['data'])
  const data = JSON.parse(form.get('data'))
  sent.push(data)
  res.writeHead(200, { 'Content-Type': 'application/jsonl' })
  res.end(events.map(event => JSON.stringify(event)).join('\n') + '\n')
}
const server = createServer((req, res) => {
  serve(req, res).catch(error => {
    failure = error
    res.destroy()
  })
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/chat'
try {
  const api = createClient(base, { cookie: 'session=guest' })
  const [available] = await api.models()
  assert.equal(supportsTools(available), true)
  assert.equal(supportsTools(null), false)
  assert.equal(supportsTools({ ...model, supportsTools: 'true' }), false)
  const preferences = await api.toolsOverrides()
  assert.deepEqual(preferences, overrides)
  assert.equal(supportsTools(available, preferences), false)
  assert.equal(supportsTools({ id: 'org/other', supportsTools: false }, preferences), true)
  settings = { toolsOverrides: { [model.id]: 'true' } }
  await assert.rejects(api.toolsOverrides(), /Invalid Chat UI response/)
  const servers = await api.servers()
  assert.deepEqual(servers, [weather, local])
  const seen = []
  await api.send(chat, {
    inputs: 'Weather?', id: parent,
    servers: [{ ...servers[0], headers: credentials, oauthConnectionId: 'private' }, servers[1]]
  }, event => seen.push(event))
  assert.deepEqual(seen, events)
  assert.deepEqual(sent[0].selectedMcpServerNames, ['Weather', 'Notes'])
  assert.deepEqual(sent[0].selectedMcpServers, [])
  assert.ok(!JSON.stringify(sent[0]).includes(weather.url))
  assert.ok(!JSON.stringify(sent[0]).includes('private'))
  await api.send(chat, { inputs: 'Edit', id: parent, is_retry: true, servers: [servers[1]] })
  assert.deepEqual(sent[1].selectedMcpServerNames, ['Notes'])
  assert.deepEqual(sent[1].selectedMcpServers, [])
  await api.send(chat, { id: parent, is_retry: true, servers: [] })
  assert.equal(Object.hasOwn(sent[2], 'inputs'), false)
  await api.send(chat, { id: parent, inputs: 'No tools' })
  for (const turn of sent.slice(2)) {
    assert.deepEqual(turn.selectedMcpServerNames, [])
    assert.deepEqual(turn.selectedMcpServers, [])
  }

  const count = requests.length
  const token = createClient(base, { token: 'test-token' })
  await assert.rejects(token.send(chat, { inputs: 'No', servers }), /session/)
  const other = createClient(base, { cookie: 'session=guest' })
  await assert.rejects(other.send(chat, { inputs: 'No', servers }), { code: 'CHAT_TOOLS' })
  servers[0].url = 'https://different.example/mcp'
  for (const selection of [null, 'Weather', [servers[0]], [weather, weather], [custom], [null]]) {
    await assert.rejects(api.send(chat, { inputs: 'No', servers: selection }), { code: 'CHAT_TOOLS' })
  }
  const signal = AbortSignal.abort()
  await assert.rejects(api.toolsOverrides(signal), { name: 'AbortError' })
  await assert.rejects(api.servers(signal), { name: 'AbortError' })
  assert.equal(requests.length, count)

  catalog = [local]
  assert.deepEqual(await api.servers(), [local])
  await assert.rejects(api.send(chat, { inputs: 'Stale', servers: [weather] }), { code: 'CHAT_TOOLS' })
  const expired = createClient(base, { cookie: 'session=expired' })
  await assert.rejects(expired.servers(), { status: 401, message: 'Chat UI HTTP 401' })
  assert.equal(sent.length, 4)
  catalog = [custom, local]
  await api.send(chat, { inputs: 'Both', servers: await api.servers() })
  assert.deepEqual(sent[4].selectedMcpServerNames, [custom.name, local.name])
  assert.deepEqual(sent[4].selectedMcpServers, [{ name: custom.name, url: custom.url, headers: [] }])
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS Chat UI MCP discovery, model preferences, selection, retries and tool events')
