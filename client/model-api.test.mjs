import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createClient } from './api.js'

const chatId = '0123456789abcdef01234567'
const old = 'org/old model'
const model = 'org space/É+one%?#'
const bare = 'local model'
const detailPath = '/chat/api/v2/models/org%20space/%C3%89%2Bone%25%3F%23'
const localPath = '/chat/api/v2/models/local%20model'
const chatPath = '/chat/api/v2/conversations/' + chatId
const original = {
  id: chatId, model: old, title: 'Weather',
  messages: [{ id: 'reply', from: 'assistant', content: 'Sunny', updates: [{ type: 'turnState', state: 'done' }] }]
}
const settings = {
  activeModel: bare, streamingMode: 'smooth', directPaste: true, hapticsEnabled: false,
  shareConversationsWithModelAuthors: false, customPrompts: { [old]: 'Keep me' },
  customPromptsEnabled: {}, hidePromptExamples: {}, multimodalOverrides: {},
  toolsOverrides: {}, artifactsOverrides: {}, providerOverrides: { [model]: 'cpu' },
  reasoningOverrides: {}, reasoningEffortOverrides: {}
}
const summary = {
  id: model, displayName: 'One', name: 'one', description: 'A local model',
  supportsTools: true, supportsReasoning: false, supportsArtifacts: true,
  multimodal: true, multimodalAcceptedMimetypes: ['image/*'], defaultProvider: 'cpu',
  promptExamples: [{ title: 'Try it', prompt: 'Why?' }]
}
const provider = { provider: 'cpu', token: 'private' }
const privateData = { endpoints: [{ apiKey: 'private' }], providers: [{ supports_tools: true }, provider],
  parameters: { temperature: 0.4, max_tokens: 2048, stop: ['end'], password: 'private' } }
let saved = original
let mode = ''
let failure
const calls = []
const controller = new AbortController()
const writes = () => calls.filter(path => !path.startsWith('GET '))
async function serve(req, res) {
  const url = req.url
  const route = req.method + ' ' + url
  calls.push(route)
  const bytes = []
  for await (const chunk of req) bytes.push(chunk)
  const body = Buffer.concat(bytes).toString()
  const json = (data, meta) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ json: data, meta }))
  }
  const fail = status => res.writeHead(status).end('private server text')
  assert.ok(url.startsWith('/chat/api/v2/'))
  if (req.headers.authorization) {
    assert.equal(req.headers.authorization, 'Bearer reader')
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.method, 'GET')
  } else assert.equal(req.headers.cookie, 'session=owner')
  if (req.method === 'GET') {
    assert.equal(body, '')
    if (url === '/chat/api/v2/models') {
      const rows = [{ ...summary, ...privateData }, { id: bare }]
      if (mode === 'listed') rows.push({ id: old })
      if (mode === 'duplicate') rows.push({ id: model })
      if (mode === 'wrong type') rows[0].supportsTools = 'false'
      return json(rows)
    }
    if (url === detailPath) {
      if (mode === 'redirect') return res.writeHead(302, { Location: '/outside' }).end()
      return json({ ...summary, ...privateData, id: mode === 'mismatch' ? old : model, logoUrl: null },
        { values: { logoUrl: ['undefined'] }, v: 1 })
    }
    if (url === localPath) return json({ id: bare })
    if (url === '/chat/api/v2/models/org/old%20model') {
      if (mode === 'still reachable') return json({ id: old })
      return fail(mode === 'outage' ? 503 : 404)
    }
    if (url === '/chat/api/v2/user/settings') return json(settings)
    assert.equal(url, chatPath)
    if (mode === 'lost readback' && saved.model === model) return fail(503)
    return json(saved)
  }
  assert.equal(req.headers.origin, origin)
  if (req.method === 'POST') {
    assert.equal(body, '')
    assert.ok([detailPath + '/subscribe', localPath + '/subscribe'].includes(url))
    if (mode === 'denied') return fail(401)
    if (mode !== 'ignored') settings.activeModel = url.startsWith(detailPath) ? model : bare
    return res.end()
  }
  assert.equal(route, 'PATCH ' + chatPath)
  assert.equal(req.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(body), { model })
  if (mode === 'denied') return fail(403)
  if (mode === 'abort') { controller.abort(); return res.end() }
  if (mode === 'empty') return res.end()
  if (mode === 'negative') return json({ success: false })
  if (mode !== 'ignored') {
    saved = { ...original, model, messages: original.messages.map(message =>
      ({ ...message, routerMetadata: { route: '', model: old } })) }
  }
  return json({ success: true })
}

const server = createServer((req, res) => serve(req, res).catch(error => { failure = error; res.destroy() }))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/chat/'
const api = createClient(base, { cookie: 'session=owner' })
const token = createClient(base, { token: 'reader' })
const invalid = { code: 'CHAT_MODEL' }
const http = status => ({ status, message: 'Chat UI HTTP ' + status })
try {
  assert.deepEqual(await api.models(), [summary, { id: bare }])
  assert.deepEqual(await token.modelDetails(model), { ...summary, providers: [{ provider: 'cpu' }],
    parameters: { temperature: 0.4, max_tokens: 2048, stop: ['end'] } })
  assert.deepEqual(await api.modelDetails(bare), { id: bare, providers: [] })
  assert.deepEqual(await api.providers(model), ['cpu'])
  mode = 'mismatch'
  await assert.rejects(api.modelDetails(model), invalid)
  mode = 'redirect'
  await assert.rejects(api.modelDetails(model), http(302))
  for (mode of ['duplicate', 'wrong type']) await assert.rejects(api.models(), invalid)
  mode = ''
  const before = calls.length
  for (const id of ['', '/test', '../go', 'org/.', 'a/b/c', 'bad\\path', 'https://host', 'id\n', '\ud800']) {
    await assert.rejects(api.modelDetails(id), invalid)
    await assert.rejects(api.subscribeModel(id), invalid)
  }
  await assert.rejects(token.subscribeModel(model), invalid)
  await assert.rejects(token.replaceModel(original, model), invalid)
  for (const key of ['shared', 'managedBy', 'automationRepoUrl', 'slackThreadUrl', 'mlAssistant']) {
    await assert.rejects(api.replaceModel({ ...original, [key]: true }, model), invalid)
  }
  await assert.rejects(api.replaceModel({ ...original, id: 'shortID' }, model), invalid)
  assert.equal(calls.length, before)

  assert.deepEqual(await api.subscribeModel(model), { ...settings, activeModel: model })
  assert.equal(settings.activeModel, model)
  assert.deepEqual(calls.slice(-2), ['POST ' + detailPath + '/subscribe', 'GET /chat/api/v2/user/settings'])
  assert.equal((await api.subscribeModel(model)).activeModel, model)
  mode = 'ignored'
  await assert.rejects(api.subscribeModel(bare), invalid)
  mode = 'denied'
  await assert.rejects(api.subscribeModel(bare), http(401))
  mode = ''
  assert.equal((await api.subscribeModel(bare)).activeModel, bare)

  const initial = writes().length
  for (mode of ['listed', 'still reachable']) await assert.rejects(api.replaceModel(original, model), invalid)
  mode = 'outage'
  await assert.rejects(api.replaceModel(original, model), http(503))
  mode = ''
  await assert.rejects(api.replaceModel(original, 'org/not-listed'), invalid)
  for (const extra of [{ model: bare }, { managedBy: { kind: 'slack' } }, { turnState: { status: 'running' } },
    { messages: [{ ...original.messages[0], updates: [{ type: 'finalAnswer' },
      { type: 'status', status: 'started' }, { type: 'status', status: 'finished' }] }] },
    { messages: [{ ...original.messages[0], updates: [{ type: 'turnState', state: 'awaiting_input' }] }] }]) {
    saved = { ...original, ...extra }
    await assert.rejects(api.replaceModel(original, model), invalid)
  }
  assert.equal(writes().length, initial)
  saved = original
  for (mode of ['negative', 'empty', 'ignored']) await assert.rejects(api.replaceModel(original, model), invalid)
  mode = 'denied'
  await assert.rejects(api.replaceModel(original, model), http(403))
  mode = 'abort'
  await assert.rejects(api.replaceModel(original, model, controller.signal), { name: 'AbortError' })
  const aborted = calls.length
  await assert.rejects(api.subscribeModel(bare, controller.signal), { name: 'AbortError' })
  assert.equal(calls.length, aborted)

  mode = 'lost readback'
  await assert.rejects(api.replaceModel(original, model), http(503))
  const after = writes().length
  mode = ''
  assert.deepEqual(await api.replaceModel(original, model), saved)
  assert.equal(writes().length, after)
  saved = original
  const first = api.replaceModel(original, model)
  await assert.rejects(api.replaceModel(original, model), /already in progress/)
  const updated = await first
  assert.deepEqual(updated, saved)
  assert.equal(updated.model, model)
  assert.equal(updated.messages[0].routerMetadata.model, old)
  assert.deepEqual(calls.slice(-3), ['GET ' + chatPath, 'PATCH ' + chatPath, 'GET ' + chatPath])
  assert.equal(original.model, old)
  assert.equal(settings.activeModel, bare)
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS Chat UI model catalog, escaped routes, subscription and verified model replacement')
