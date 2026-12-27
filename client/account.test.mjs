import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createClient } from './api.js'

const id = 'a'.repeat(24)
const config = {
  PUBLIC_APP_NAME: 'Harbor Chat', PUBLIC_APP_DESCRIPTION: 'A local deployment',
  PUBLIC_CAVEAT: 'Line 1\nLine 2', PUBLIC_APP_ASSETS: 'huggingchat',
  PUBLIC_ORIGIN: 'https://invalid.example/untrusted', PUBLIC_GOOGLE_ANALYTICS_ID: 'omitted'
}
const flags = {
  enableAssistants: true, loginEnabled: true, isAdmin: true,
  transcriptionEnabled: false, taskModelId: 'local/base', mlAssistantModels: ['local/assistant'],
  slackMcpSync: { saved: false }, traceDatasetPush: false
}
const profile = {
  id, username: 'Диана', email: 'diana@example.invalid', isAdmin: false, isEarlyAccess: true,
  outOfCredits: { billingOrganization: 'example' }
}
const calls = []
let crossed = 0
let failure
let mode
let modified
const outside = createServer((req, res) => { crossed++; res.writeHead(403).end() })
outside.listen(0, '127.0.0.1')
await once(outside, 'listening')
const other = 'http://127.0.0.1:' + outside.address().port

async function serve(req, res) {
  calls.push(req.method + ' ' + req.url)
  const { authorization, cookie } = req.headers
  if (authorization) assert.ok(!cookie && req.url.startsWith('/chat/api/'))
  const signed = cookie === 'session=synthetic; extra=local'
  const token = authorization === 'Bearer synthetic'
  const json = (value, meta) => res.writeHead(200, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ json: value, meta }))
  if (authorization && !token) return res.writeHead(401).end('private error')
  if (req.method === 'GET') {
    if (req.url === '/chat/api/v2/public-config') {
      if (mode === 'automatic-login') return res.writeHead(302, { Location: other + '/login' }).end()
      return json(modified?.config ?? config)
    }
    if (req.url === '/chat/api/v2/feature-flags') return json(modified?.flags ?? flags)
    assert.equal(req.url, '/chat/api/v2/user')
    if (!signed && !token) return json(null)
    if (mode === 'expired') return json(null)
    if (mode === 'missing') return json(undefined)
    if (mode === 'trusted') {
      return json({ ...profile, username: null, outOfCredits: { billingOrganization: null } },
        { values: { username: ['undefined'], 'outOfCredits.billingOrganization': ['undefined'] }, v: 1 })
    }
    return json(modified?.user ?? { ...profile, avatarUrl: other + '/private', ignored: 'omitted' })
  }
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/chat/logout')
  assert.ok(signed && !authorization)
  assert.equal(req.headers.origin, origin)
  assert.equal(req.headers['content-type'], 'application/x-www-form-urlencoded')
  for await (const chunk of req) assert.equal(chunk.length, 0)
  if (mode === 'refused') return res.writeHead(403).end('private error')
  if (mode === 'uncertain') return res.writeHead(503).end('private error')
  if (mode === 'dropped') return res.destroy()
  if (mode === 'json') return json(true)
  const location = {
    absolute: origin + '/chat/', outside: other + '/chat/', wrong: '/chat/login',
    query: '/chat/?next=private', wrongBase: '/', protocolRelative: '//' + new URL(other).host + '/chat/'
  }[mode] ?? '/chat/'
  res.writeHead(mode === 'temporary' ? 307 : 302, {
    Location: location, 'Set-Cookie': 'session=; Max-Age=0; HttpOnly; Path=/'
  }).end('private body')
}

const server = createServer((req, res) => serve(req, res).catch(error => { failure = error; res.destroy() }))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/chat/'
const signedIn = () => createClient(base, { cookie: 'session=synthetic; extra=local' })
const errorWith = reason => error => error?.code === 'CHAT_ACCOUNT' && error.reason === reason &&
  !/private|omitted|synthetic|example\.invalid/.test(error.message)

try {
  const guest = createClient(base)
  assert.deepEqual(await guest.sessionAccess(), { user: null, loginRequired: true })
  assert.equal((await signedIn().sessionAccess()).user.id, id)
  assert.equal((await signedIn().sessionAccess()).loginRequired, false)
  mode = 'expired'
  await assert.rejects(createClient(base, { token: 'synthetic' }).sessionAccess(), errorWith('guest'))
  mode = undefined
  const guestInfo = await guest.accountInfo()
  assert.equal(guestInfo.user, null)
  assert.equal(guestInfo.readOnly, true)
  assert.equal(guestInfo.canSignOut, false)
  assert.equal(guestInfo.loginUrl, base + 'login')
  await assert.rejects(guest.signOut(id), errorWith('guest'))
  modified = { flags: { ...flags, loginEnabled: false, taskModelId: null, slackMcpSync: null } }
  const open = await guest.accountInfo()
  assert.deepEqual(await guest.sessionAccess(), { user: null, loginRequired: false })
  assert.equal(open.loginUrl, '')
  assert.equal(open.readOnly, false)
  modified = undefined

  const token = createClient(base, { token: 'synthetic' })
  const readOnly = await token.accountInfo()
  assert.deepEqual(readOnly.user, profile)
  assert.equal(readOnly.readOnly, true)
  assert.equal(readOnly.canSignOut, false)
  const before = calls.length
  await assert.rejects(token.signOut(id), errorWith('token'))
  await assert.rejects(signedIn().signOut('bad id'), errorWith('invalid'))
  await assert.rejects(signedIn().accountInfo(AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(signedIn().signOut(id, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, before)
  await assert.rejects(createClient(base, { token: 'rejected' }).accountInfo(), { status: 401 })
  mode = 'automatic-login'
  await assert.rejects(guest.accountInfo(), { status: 302 })
  mode = 'trusted'
  const trusted = await signedIn().accountInfo()
  assert.equal(trusted.user.username, '')
  assert.equal(trusted.user.outOfCredits.billingOrganization, '')
  mode = 'missing'
  await assert.rejects(signedIn().accountInfo(), errorWith('invalid'))
  mode = 'expired'
  await assert.rejects(signedIn().signOut(id), errorWith('guest'))
  mode = ''
  await assert.rejects(signedIn().signOut('b'.repeat(24)), errorWith('changed'))

  for (modified of [
    { config: { ...config, PUBLIC_APP_NAME: 'private\r\nlabel' } },
    { config: { ...config, PUBLIC_APP_DESCRIPTION: '\ud800' } },
    { config: { ...config, PUBLIC_APP_ASSETS: [] } },
    { flags: { ...flags, loginEnabled: 'true' } },
    { flags: { ...flags, taskModelId: 1 } },
    { flags: { ...flags, mlAssistantModels: [null] } },
    { flags: { ...flags, slackMcpSync: { saved: 'yes' } } },
    { user: { ...profile, id: 'private' } },
    { user: { ...profile, isAdmin: 1 } },
    { user: { ...profile, username: 'private\0name' } },
    { user: { ...profile, outOfCredits: { billingOrganization: {} } } }
  ]) await assert.rejects(signedIn().accountInfo(), errorWith('invalid'))
  modified = undefined
  assert.ok(calls.every(call => call.startsWith('GET /chat/api/v2/')))

  for (mode of ['outside', 'protocolRelative', 'wrong', 'query', 'wrongBase', 'temporary', 'json', 'uncertain', 'dropped']) {
    const start = calls.length
    const uncertain = signedIn()
    await assert.rejects(uncertain.signOut(id), error => errorWith('uncertain')(error) && error.uncertain)
    assert.deepEqual(calls.slice(start), ['GET /chat/api/v2/user', 'POST /chat/logout'])
    if (mode === 'uncertain') assert.equal((await uncertain.accountInfo()).user.id, id)
  }
  const api = signedIn()
  mode = 'refused'
  await assert.rejects(api.signOut(id), { status: 403, message: 'Chat UI HTTP 403' })
  const info = await api.accountInfo()
  assert.deepEqual(info, {
    user: profile, ...flags, appName: 'Harbor Chat', huggingChat: true,
    description: 'A local deployment', caveat: 'Line 1\nLine 2', loginUrl: base + 'login',
    readOnly: false, canSignOut: true
  })
  for (mode of ['', 'absolute']) {
    const client = mode ? signedIn() : api
    const start = calls.length
    const completion = client.signOut(id)
    await assert.rejects(client.signOut(id), errorWith('busy'))
    assert.equal(await completion, true)
    await assert.rejects(client.signOut(id), errorWith('closed'))
    await assert.rejects(client.account(), /Chat UI session is closed/)
    assert.deepEqual(calls.slice(start), ['GET /chat/api/v2/user', 'POST /chat/logout'])
  }
  const pending = calls.length
  token.disconnect()
  await assert.rejects(token.accountInfo(), /Chat UI session is closed/)
  assert.equal(calls.length, pending)
  assert.equal(crossed, 0)
} finally {
  for (const service of [server, outside]) {
    service.closeAllConnections()
    service.close()
  }
  if (failure) throw failure
}
console.log('PASS Chat UI account details, guest and token access, scoped logout and uncertain outcomes')
