import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createClient } from './api.js'
import { supportsTools } from './tools.js'

const id = '0123456789abcdef01234567'
const model = 'org/current'
const defaults = {
  activeModel: 'org/old', streamingMode: 'smooth', directPaste: false, hapticsEnabled: true,
  shareConversationsWithModelAuthors: false, hidePromptExamples: { old: true },
  customPrompts: { old: 'Keep this prompt.' }, customPromptsEnabled: { old: false },
  toolsOverrides: { old: true }, multimodalOverrides: {}, artifactsOverrides: { old: true },
  providerOverrides: { old: 'preferred' }, reasoningOverrides: {}, reasoningEffortOverrides: { old: 'low' }
}
const privateFields = {
  welcomeModalSeen: true, welcomeModalSeenAt: '2026-01-02T03:04:05.000Z',
  mlInternOnboardingSeen: false, billingOrganization: 'keep', billingResourceGroup: id
}
const guest = structuredClone(defaults)
const signedIn = structuredClone(defaults)
const requests = []
const writes = []
const created = []
let failure
let hosted = false
let mode = ''
async function serve(req, res) {
  requests.push(req.method + ' ' + req.url)
  const token = req.headers.authorization === 'Bearer test'
  const account = token || req.headers.cookie === 'session=signed'
  // A fresh guest has no persistent settings until a POST issues a cookie.
  const state = account ? signedIn : req.headers.cookie === 'session=guest' ? guest : defaults
  const json = (value, meta) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ json: value, meta }))
  }
  if (req.method === 'GET') {
    if (req.url === '/chat/api/v2/user') return json(account ? { id, username: 'Bob', email: 'omit' } : null)
    if (req.url === '/chat/api/v2/public-config') return json({ PUBLIC_APP_ASSETS: hosted ? 'huggingchat' : 'chatui' })
    if (req.url === '/chat/api/v2/models/org/current') {
      return json({ id: model, providers: [{ provider: 'cpu' }, { provider: 'cpu' }, { provider: 'gpu' }] })
    }
    assert.equal(req.url, '/chat/api/v2/user/settings')
    if (mode === 'incomplete') return json({ toolsOverrides: state.toolsOverrides })
    if (mode === 'lost') return res.writeHead(503).end('private read error')
    return json({ ...state, ...privateFields }, { values: { welcomeModalSeenAt: ['Date'] }, v: 1 })
  }
  assert.equal(req.method, 'POST')
  assert.equal(req.headers.authorization, undefined)
  assert.equal(req.headers.origin, origin)
  assert.equal(req.headers['content-type'], 'application/json')
  const parts = []
  for await (const part of req) parts.push(part)
  const data = JSON.parse(Buffer.concat(parts))
  if (req.url === '/chat/conversation') {
    created.push(data)
    const root = crypto.randomUUID()
    const preprompt = data.preprompt ?? 'Model default'
    const chat = { id, model, title: 'New Chat', preprompt, rootMessageId: root,
      messages: [{ id: root, from: 'system', content: preprompt, ancestors: [], children: [] }] }
    return res.end(JSON.stringify({ conversationId: id, conversation: JSON.stringify({ json: chat }) }))
  }
  assert.equal(req.url, '/chat/api/v2/user/settings')
  // Omission of any defaulted field would reset it. Billing and onboarding
  // must stay absent so the route's $set preserves them.
  assert.deepEqual(Object.keys(data).sort(), Object.keys(defaults).sort())
  writes.push(data)
  if (mode === 'denied') return res.writeHead(401).end('private error detail')
  if (!req.headers.cookie) res.setHeader('Set-Cookie', 'session=guest; Path=/; HttpOnly')
  if (mode !== 'discard') Object.assign(account ? signedIn : guest, data)
  if (mode === 'dropRead') mode = 'lost'
  res.writeHead(mode === 'noContent' ? 204 : 200).end()
}
const server = createServer((req, res) => {
  serve(req, res).catch(error => { failure = error; res.destroy() })
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/chat'
try {
  const api = createClient(base)
  assert.equal(await api.account(), null)
  assert.equal(await api.isHuggingChat(), false)
  assert.deepEqual(await api.providers(model), ['cpu', 'gpu'])
  const original = await api.settings()
  assert.deepEqual(original, defaults)
  original.customPrompts[model] = 'Local edit'
  const prompt = 'Answer in English.\nCafé 🐝'
  const patch = {
    activeModel: model, streamingMode: 'raw', customPrompts: { [model]: prompt },
    toolsOverrides: { [model]: true }, multimodalOverrides: { [model]: true },
    reasoningOverrides: { [model]: true }, reasoningEffortOverrides: { [model]: 'medium' }
  }
  const save = api.saveSettings(patch)
  await assert.rejects(api.saveSettings({ directPaste: true }), /in progress/)
  const saved = await save
  assert.equal(writes.length, 1)
  assert.deepEqual(saved, guest)
  assert.equal(saved.customPrompts.old, defaults.customPrompts.old)
  assert.equal(saved.shareConversationsWithModelAuthors, false)
  assert.equal(supportsTools({ id: model }, await api.toolsOverrides()), true)
  assert.deepEqual(await createClient(base, { cookie: 'session=guest' }).settings(), saved)
  assert.deepEqual(await createClient(base).settings(), defaults)
  assert.equal((await api.create(model, undefined, saved)).messages[0].content, prompt)
  guest.customPrompts.other = 'New on another device'
  const disabled = await api.saveSettings({ customPromptsEnabled: { [model]: false } })
  assert.equal(disabled.customPrompts[model], prompt)
  assert.equal(disabled.customPrompts.other, 'New on another device')
  assert.equal((await api.create(model, undefined, disabled)).preprompt, '')
  mode = 'noContent'
  guest.customPrompts.other = 'Changed concurrently'
  const reset = await api.saveSettings({ customPrompts: { [model]: null }, customPromptsEnabled: { [model]: null } })
  assert.equal(reset.customPrompts.other, 'Changed concurrently')
  assert.equal((await api.create(model, undefined, reset)).preprompt, 'Model default')
  assert.deepEqual(created, [{ model, preprompt: prompt }, { model, preprompt: '' }, { model }])
  assert.equal(writes.length, 3)
  await api.saveSettings({ activeModel: model })
  assert.equal(writes.length, 3)

  const count = requests.length
  for (const patch of [
    { theme: 'dark' }, { billingOrganization: 'other' }, { welcomeModalSeen: true },
    { activeModel: '' }, { streamingMode: 'other' }, { directPaste: 1 }, { customPrompts: [] },
    { toolsOverrides: { other: 'true' } }, { reasoningEffortOverrides: { other: 'max' } },
    JSON.parse('{"customPrompts":{"__proto__":"test"}}')
  ]) await assert.rejects(api.saveSettings(patch), { code: 'CHAT_SETTINGS' })
  await assert.rejects(api.providers('../other'), /model ID/)
  await assert.rejects(api.saveSettings({ activeModel: 'x' }, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(requests.length, count)

  mode = 'incomplete'
  await assert.rejects(api.saveSettings({ directPaste: true }), /Invalid Chat UI settings/)
  assert.deepEqual(await api.toolsOverrides(), saved.toolsOverrides)
  mode = ''
  guest.customPrompts[model] = 'Remote edit'
  await assert.rejects(api.saveSettings({ customPrompts: { [model]: 'Mine' } }), /changed elsewhere/)
  assert.equal(writes.length, 3)
  assert.equal((await api.settings()).customPrompts[model], 'Remote edit')
  mode = 'denied'
  await assert.rejects(api.saveSettings({ directPaste: true }), { status: 401, message: 'Chat UI HTTP 401' })
  assert.equal((await api.settings()).directPaste, false)
  mode = 'discard'
  await assert.rejects(api.saveSettings({ directPaste: true }), /did not retain/)
  assert.equal((await api.settings()).directPaste, false)
  mode = 'dropRead'
  await assert.rejects(api.saveSettings({ directPaste: true }), { status: 503 })
  await assert.rejects(api.saveSettings({ directPaste: false }), /Reload settings/)
  assert.equal(writes.length, 6)
  mode = ''
  assert.equal((await api.settings()).directPaste, true)

  const signed = createClient(base, { cookie: 'session=signed' })
  hosted = true
  assert.deepEqual(await signed.account(), { id, username: 'Bob' })
  assert.equal(await signed.isHuggingChat(), true)
  await assert.rejects(signed.saveSettings({ toolsOverrides: { [model]: true } }), /provider manages/)
  await signed.saveSettings({ providerOverrides: { [model]: 'fastest' }, hapticsEnabled: false })
  const token = createClient(base, { token: 'test' })
  assert.deepEqual(await token.account(), { id, username: 'Bob' })
  assert.equal((await token.settings()).providerOverrides[model], 'fastest')
  const before = requests.length
  await assert.rejects(token.saveSettings({ activeModel: model }), /session/)
  assert.equal(requests.length, before)
  assert.equal(signedIn.hapticsEnabled, false)
  assert.equal(guest.hapticsEnabled, true)
} finally {
  server.closeAllConnections()
  server.close()
  if (failure) throw failure
}
console.log('PASS Chat UI guest and account settings, merge conflicts, readback, recovery and system prompts')
