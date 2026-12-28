import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { transformSync } from 'esbuild'

// The same two pinned aliases as build.mjs. Node can strip the interfaces
// directly, but MessageUpdate.ts also contains runtime TypeScript enums.
const types = new URL('./upstream/src/lib/types/', import.meta.url)
const messages = new URL('MessageUpdate.ts', types)
const aliases = new Map([
  ['$lib/types/MessageUpdate', messages.href],
  ['$lib/types/McpElicitation', new URL('McpElicitation.ts', types).href]
])
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (aliases.has(specifier)) return { shortCircuit: true, url: aliases.get(specifier) }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url !== messages.href) return next(url, context)
    const { code: source } = transformSync(readFileSync(messages, 'utf8'), { loader: 'ts', format: 'esm' })
    return { shortCircuit: true, format: 'module', source }
  }
})
const { OTHER, pendingQuestions, pendingQuestion, validateQuestion, initialAnswers,
  changeAnswer, chooseOption, changeOther, answerQuestion } = await import('./elicitation.js')
const { normalizeElicitationRequest } = await import('./upstream/src/lib/server/mcp/elicitationSchema.ts')
hooks.deregister()

const bad = { code: 'CHAT_ELICITATION' }
const now = 1700000000000
const id = 'c84d87ef-e305-44b2-a4b8-d2ee1c16cc27'
const second = 'f4e2ac6a-5b69-4356-879d-1fc1cbf60420'
const third = '899e56f7-ce41-4b38-8a69-8c821820a67e'
const request = (payload, expiresAt) => ({ type: 'elicitation', subtype: 'request', request: payload, expiresAt })
const resolved = elicitationId => ({ type: 'elicitation', subtype: 'resolved', elicitationId,
  action: 'accept', resolution: 'user', content: { private: 'not for display' } })
const turn = (id, ...updates) => ({ from: 'assistant', id, updates })
const state = state => ({ type: 'turnState', state, serverNow: now })
const message = 'Choose a meeting time.'
const server = 'Calendar'
const normalized = normalizeElicitationRequest({ message, requestedSchema: {
  type: 'object', required: ['name', 'day', 'age', 'agreed', 'room', 'days'],
  properties: {
    name: { type: 'string', minLength: 2, maxLength: 12, title: 'Name', description: 'Guest name' },
    age: { type: 'integer', default: 25, minimum: 18, maximum: 85 },
    price: { type: 'number', minimum: 0 },
    agreed: { type: 'boolean' },
    notify: { type: 'boolean' },
    reminders: { type: 'boolean', default: true },
    day: { type: 'string', format: 'date', default: '2024-02-29' },
    time: { type: 'string', format: 'date-time', default: '2024-02-29T12:30:00+02:00' },
    email: { type: 'string', format: 'email' },
    address: { type: 'string', format: 'uri' },
    room: { type: 'string', oneOf: [{ const: 'a', title: 'Room A' }, { const: 'b', title: 'Room B' }], default: 'b' },
    days: { type: 'array', items: { enum: ['Mon', 'Wed', 'Thu'] }, minItems: 1, maxItems: 2, default: ['Wed'] }
  }
} })
assert.equal(normalized.ok, true)
const form = { ...normalized.payload, elicitationId: id, server }
const question = validateQuestion(form, 'one', now + 10)
const optional = validateQuestion({ ...form, fields: [
  { ...form.fields.at(-1), required: false, default: undefined }
] }, 'one')
const optionalRows = initialAnswers(optional)
assert.equal(optional.fields[0].minItems, 1)
assert.deepEqual(answerQuestion(optional, optionalRows, 'accept').content, {})
const pickedDays = chooseOption(optional, optionalRows, 0, 'Wed')
assert.deepEqual(answerQuestion(optional, pickedDays, 'accept').content, { days: ['Wed'] })
assert.deepEqual(answerQuestion(optional, chooseOption(optional, pickedDays, 0, 'Wed'), 'accept').content, {})
const initial = initialAnswers(question)
const fill = (i, value, rows = initial) => changeAnswer(question, rows, i, value)
const accept = rows => answerQuestion(question, rows, 'accept', now)
const invalid = (i, value) => assert.throws(() => accept(fill(i, value, complete)), { ...bad, field: i })
assert.equal(initial[1].value, '25')
assert.equal(initial[3].value, false)
assert.equal(initial[4].touched, false)
assert.equal(initial[5].value, true)
assert.equal(initial[6].value, '2024-02-29')
assert.equal(new Date(initial[7].value).toISOString(), '2024-02-29T10:30:00.000Z')
assert.throws(() => accept(initial), { ...bad, field: 0 })
const complete = fill(0, 'Ada')
assert.deepEqual(accept(complete), { elicitationId: id, action: 'accept', content: {
  name: 'Ada', age: 25, agreed: false, reminders: true, day: '2024-02-29',
  time: '2024-02-29T10:30:00.000Z', room: 'b', days: ['Wed']
} })
assert.equal(initial[0].value, '')
assert.equal(accept(fill(2, '1.25e1', complete)).content.price, 12.5)
assert.equal(accept(fill(4, false, complete)).content.notify, false)
assert.equal(accept(fill(7, '2024-03-01T10:00:00+02:00', complete)).content.time, '2024-03-01T08:00:00.000Z')
assert.equal(accept(fill(8, 'ada@example.org', complete)).content.email, 'ada@example.org')
assert.equal(accept(fill(9, 'https://example.org', complete)).content.address, 'https://example.org')
invalid(0, 'A')
invalid(0, 'A'.repeat(13))
for (const value of [' ', '0x20', '18.5', '17', '86', 'Infinity', '9007199254740993']) invalid(1, value)
invalid(2, '-0.1')
invalid(2, '1e999')
invalid(3, 'true')
invalid(6, '2023-02-29')
invalid(7, '2024-02-31T10:00')
invalid(7, '2024-02-02T24:30')
invalid(8, 'missing-domain')
invalid(9, '/not-an-absolute-uri')
invalid(10, 'invented')
invalid(11, [])
invalid(11, ['Mon', 'Mon'])
invalid(11, ['Thu', 'Fri'])
assert.throws(() => fill(0, 'bad\0text'), bad)
assert.throws(() => fill(0, '\ud800'), bad)
const edited = chooseOption(question, chooseOption(question, complete, 10, 'a'), 11, 'Mon')
assert.deepEqual(accept(edited).content.days, ['Wed', 'Mon'])
assert.deepEqual(complete[11].value, ['Wed'])
assert.equal(accept(edited).content.room, 'a')
assert.throws(() => chooseOption(question, edited, 11, 'Thu'), bad)
assert.deepEqual(accept(chooseOption(question, edited, 11, 'Wed')).content.days, ['Mon'])
assert.throws(() => chooseOption(question, edited, 10, OTHER), bad)
assert.throws(() => changeOther(question, edited, 10, 'new room'), bad)
assert.throws(() => answerQuestion(question, complete, 'send', now), bad)
for (const action of ['decline', 'cancel']) {
  assert.deepEqual(answerQuestion(question, complete, action, now), { elicitationId: id, action })
  assert.deepEqual(answerQuestion(question, initial, action, now), { elicitationId: id, action })
  assert.throws(() => answerQuestion(question, complete, action, now + 10), /expired/)
}
assert.throws(() => answerQuestion(question, complete, 'accept', now + 10), /expired/)
assert.throws(() => accept(complete.slice(1)), bad)

// askUserQuestion.ts puts a single or multiple select in each step.
const options = ['North', 'South'].map(value => ({ label: value, value, description: 'Go ' + value }))
const pick = { kind: 'select', name: 'q1', required: true, multiple: false, allowOther: true,
  title: 'Direction', description: 'Which direction?', options }
const ask = { elicitationId: second, mode: 'form', server: '', source: 'assistant', message: 'A few things to decide.',
  fields: [pick, { ...pick, name: 'q2', title: 'Routes', multiple: true, minItems: 1 }] }
const assistant = validateQuestion(ask, 'two')
const original = initialAnswers(assistant)
const choose = (rows, i, option) => chooseOption(assistant, rows, i, option)
const send = rows => answerQuestion(assistant, rows, 'accept')
const typed = choose(choose(original, 0, 'North'), 0, OTHER)
assert.throws(() => send(typed), { ...bad, field: 0 })
assert.throws(() => changeOther(assistant, typed, 0, 'A'.repeat(201)), bad)
const first = changeOther(assistant, typed, 0, '  East  ')
assert.throws(() => send(first), { ...bad, field: 1 })
const extra = choose(choose(first, 1, 'South'), 1, OTHER)
assert.throws(() => send(changeOther(assistant, extra, 1, 'South')), { ...bad, field: 1 })
const all = changeOther(assistant, extra, 1, ' West ')
assert.deepEqual(send(all), { elicitationId: second, action: 'accept', content: { q1: 'East', q2: ['South', 'West'] } })
assert.deepEqual(send(choose(choose(all, 1, OTHER), 0, 'North')).content, { q1: 'North', q2: ['South'] })
assert.deepEqual(send(changeOther(assistant, all, 1, 'A'.repeat(200))).content.q2, ['South', 'A'.repeat(200)])
assert.throws(() => answerQuestion({ ...assistant, elicitationId: id }, all, 'accept'), bad)
assert.deepEqual(answerQuestion({ ...assistant, messageId: 'saved' }, all, 'accept'), send(all))

// Display a checked, copyable link only. A URL acknowledgement never
// serializes form contents or the destination.
const link = { elicitationId: third, server, message: 'Use this link.', mode: 'url', url: 'https://example.org/path?one=1' }
const url = validateQuestion(link, 'three')
assert.equal(url.host, 'example.org')
assert.deepEqual(url.warnings, [])
assert.equal(url.url, link.url)
for (const action of ['accept', 'decline', 'cancel']) {
  assert.deepEqual(answerQuestion(url, complete, action), { elicitationId: third, action })
}
for (const host of ['localhost', 'example.local', '127.0.0.1', '[::1]', '10.1.0.1', '172.16.0.1', '192.168.1.1']) {
  const local = validateQuestion({ ...link, url: 'http://' + host + '/' }, 'three')
  assert.equal(local.warnings.length, 2)
}
assert.match(validateQuestion({ ...link, url: 'https://xn--bcher-kva.example/' }, 'three').warnings[0], /punycode/)
for (const url of ['data:,hello', 'file:///tmp/note', 'javascript:void(0)', '//example.org/', 'https://user@example.org',
  'https://example.org/\n', 'https://example.org/\\x', 'https://example.org/' + 'a'.repeat(4096)]) {
  assert.throws(() => validateQuestion({ ...link, url }, 'three'), bad)
}

// Resolution, even one from another tab, wins over a duplicate request.
const pending = request(form, now + 10)
const a = turn('one', pending, state('running'))
const b = turn('two', request(ask), state('awaiting_input'))
const c = turn('three', request(link), { type: 'status', status: 'finished' })
const path = [a, { from: 'user', id: 'u', updates: [resolved(id)] }, b, c]
const ids = (path, overlay, time = now) => pendingQuestions(path, overlay, time).map(q => q.elicitationId)
assert.deepEqual(ids(path), [id, second, third])
assert.deepEqual(pendingQuestion(path, null, now), question)
assert.deepEqual(ids(path, null, now + 10), [second, third])
assert.deepEqual(ids(path, turn('one', pending)), [id, second, third])
assert.deepEqual(ids(path, turn('one', resolved(id), pending)), [second, third])
assert.deepEqual(ids(path, turn('two', resolved(second))), [id, third])
assert.deepEqual(ids(path, turn('sibling', resolved(second))), [id, second, third])
assert.deepEqual(ids([a], b), [id])
assert.deepEqual(ids([turn('two')], b), [second])
assert.deepEqual(ids([a, turn('two', resolved(id))]), [])
assert.deepEqual(ids([turn('one', pending, request({ ...form, message: 'Changed' }, now + 10))]), [])
assert.deepEqual(ids([a, turn('different', pending)]), [])
assert.equal(pendingQuestion([{ ...b, interrupted: true }]), null)
assert.equal(pendingQuestion([turn('two', request(ask), state('done'))]), null)
assert.equal(pendingQuestion([turn('two', request(ask), state('failed'))]), null)
assert.equal(pendingQuestion([turn('two', request(ask), { type: 'finalAnswer' })]), null)
assert.equal(pendingQuestion([turn('two', request(ask), { type: 'status', status: 'error' })]), null)
assert.equal(pendingQuestion([turn('two', request(ask), state('awaiting_input'), { type: 'finalAnswer' })]).elicitationId, second)
assert.equal(pendingQuestion([turn('one', request(form, 'tomorrow'))]), null)
assert.equal(pendingQuestion([null, { from: 'user', updates: [pending] }, turn('one', null, {})]), null)

const grants = { ...pick, options: [{ ...options[0], setBudgetUsd: 20 }, options[1]] }
for (const unsupported of [{ ...ask, fields: [grants] }, { ...ask, reviewId: 'review' },
  { ...ask, fields: [{ ...pick, name: 'publish' }] }]) {
  assert.throws(() => validateQuestion(unsupported, 'two'), bad)
  assert.throws(() => answerQuestion({ ...unsupported, messageId: 'two' }, all, 'accept'), bad)
  assert.equal(pendingQuestion([turn('two', request(unsupported))]), null)
}
const field = { kind: 'string', name: 'x', required: false }
const plain = { ...form, fields: [field] }
for (const fields of [[], [field, field], [null], [{ ...field, name: 'constructor' }], [{ ...field, name: '__proto__' }],
  [{ ...field, name: 'prototype' }], [{ ...field, title: 'hidden\nline' }], [{ ...field, description: 'a'.repeat(1001) }],
  [{ ...field, kind: 'file' }], [{ ...field, required: 1 }], [{ ...field, format: 'password' }],
  [{ ...field, minLength: 9, maxLength: 4 }], [{ ...field, default: 5 }], [{ ...field, kind: 'number', integer: 'true' }],
  [{ ...pick, options: [options[0], options[0]] }], [{ ...pick, options: [] }], [{ ...pick, default: 'missing' }],
  [{ ...pick, options: [{ label: 'OK', value: OTHER }] }], [{ ...pick, options: Array(101).fill(options[0]) }],
  Array.from({ length: 33 }, (_, i) => ({ ...field, name: 'x' + i }))]) {
  assert.throws(() => validateQuestion({ ...form, fields }, 'one'), bad)
}
for (const patch of [{ message: '' }, { elicitationId: 'bad-id' }, { mode: 'unknown' }, { server: '' },
  { message: 'a'.repeat(2001) }, { url: 'https://example.org' }, { source: 'plugin' }]) {
  assert.throws(() => validateQuestion({ ...plain, ...patch }, 'one'), bad)
}
const large = validateQuestion({ ...form, fields: [field, { ...field, name: 'y' }] }, 'one')
const limit = changeAnswer(large, initialAnswers(large), 0, 'a'.repeat(10000))
assert.equal(answerQuestion(large, limit, 'accept').content.x.length, 10000)
assert.throws(() => answerQuestion(large, changeAnswer(large, limit, 1, 'y'), 'accept'), /too large/)
console.log('PASS pending Chat UI questions, form controls, decisions, URL warnings, server validation and limits')
