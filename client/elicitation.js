import { MAX_OTHER_CHARS } from './upstream/src/lib/types/McpElicitation.ts'
import { validateElicitationContent } from './upstream/src/lib/server/mcp/elicitationSchema.ts'
import { forDateInput } from './upstream/src/lib/utils/elicitationDate.ts'
import { isTurnEnded } from './upstream/src/lib/utils/generationState.ts'

// The wire format is the already normalized ElicitationRequestPayload.
// Never render raw JSON Schema or interpret a URL as a navigation command.
export const OTHER = '\u0000other'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const maxAnswer = 10000

function reject(message = 'Invalid Chat UI request for input.', field) {
  const error = new Error(message)
  error.code = 'CHAT_ELICITATION'
  if (field !== undefined) error.field = field
  throw error
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Reject an ambiguous label rather than silently shortening or changing it.
function label(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || !value.isWellFormed() ||
      /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/.test(value)) reject()
  return value
}

function text(value, limit, index) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0')) reject('Invalid answer text.', index)
  if (value.length > limit) reject('Use at most ' + limit + ' characters.', index)
  return value
}

function linkInfo(url) {
  label(url, 4096)
  if (!/^https?:\/\//i.test(url) || /[\s\\]/.test(url)) reject()
  let parsed
  try { parsed = new URL(url) } catch { reject() }
  if (!parsed.hostname || parsed.username || parsed.password) reject()
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '')
  const warnings = []
  if (/(^|\.)xn--/.test(hostname)) warnings.push('This address uses punycode and may imitate another domain.')
  if (parsed.protocol !== 'https:') warnings.push('This link is not encrypted.')
  if (/(^|\.)(localhost|local|internal)$/.test(hostname) ||
      /^(0|10|127|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254)\./.test(hostname) ||
      /^\[(::1?\]|::ffff:|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/.test(hostname)) {
    warnings.push('This link points into a private or local network.')
  }
  return { url, host: parsed.host, warnings }
}

function bounds(field, raw, low, high, integer) {
  for (const key of [low, high]) {
    if (raw[key] === undefined) continue
    if (!Number.isFinite(raw[key]) || (integer && (!Number.isSafeInteger(raw[key]) || raw[key] < 0))) reject()
    field[key] = raw[key]
  }
  if (field[low] > field[high]) reject()
}

function readField(raw, assistant) {
  if (!record(raw) || typeof raw.required !== 'boolean') reject()
  const { kind, name, required, default: fallback } = raw
  label(name, 200)
  if (name === 'prototype' || Object.hasOwn(Object.prototype, name)) reject()
  const field = { kind, name, required }
  // askUserQuestion.ts falls back to the entire question for a missing header.
  if (raw.title !== undefined) field.title = label(raw.title, assistant ? (raw.title === raw.description ? 4000 : 500) : 200)
  if (raw.description !== undefined) field.description = label(raw.description, assistant ? 4000 : 1000)
  if (assistant && (kind !== 'select' || name === 'publish')) reject()
  if (kind === 'boolean') {
    if (fallback !== undefined && typeof fallback !== 'boolean') reject()
  } else if (kind === 'string') {
    bounds(field, raw, 'minLength', 'maxLength', true)
    if (field.minLength > maxAnswer) reject()
    if (raw.format !== undefined) {
      if (!['email', 'uri', 'date', 'date-time'].includes(raw.format)) reject()
      field.format = raw.format
    }
    if (fallback !== undefined) text(fallback, maxAnswer)
  } else if (kind === 'number') {
    if (typeof raw.integer !== 'boolean' || (fallback !== undefined && !Number.isFinite(fallback))) reject()
    field.integer = raw.integer
    bounds(field, raw, 'minimum', 'maximum', false)
  } else if (kind === 'select') {
    if (typeof raw.multiple !== 'boolean' || !Array.isArray(raw.options) ||
        raw.options.length < (assistant ? 2 : 1) || raw.options.length > (assistant ? 4 : 100)) reject()
    field.multiple = raw.multiple
    if (raw.allowOther !== undefined) {
      if (typeof raw.allowOther !== 'boolean') reject()
      field.allowOther = raw.allowOther
    }
    const choices = new Set()
    field.options = raw.options.map(option => {
      if (!record(option) || Object.hasOwn(option, 'setBudgetUsd')) reject('Budget changes require the full Chat UI.')
      const value = label(option.value, assistant ? 500 : maxAnswer)
      if (choices.has(value)) reject()
      choices.add(value)
      const choice = { value, label: label(option.label, assistant ? 500 : 200) }
      if (option.description !== undefined) choice.description = label(option.description, assistant ? 4000 : 1000)
      return choice
    })
    if (raw.multiple) {
      bounds(field, raw, 'minItems', 'maxItems', true)
      if (field.minItems > choices.size + (field.allowOther ? 1 : 0) || (required && field.maxItems === 0)) reject()
      if (fallback !== undefined && (!Array.isArray(fallback) || fallback.length > choices.size ||
          new Set(fallback).size !== fallback.length || fallback.some(value => !choices.has(value)))) reject()
    } else if (raw.minItems !== undefined || raw.maxItems !== undefined ||
        (fallback !== undefined && !choices.has(fallback))) reject()
  } else reject()
  if (fallback !== undefined) field.default = Array.isArray(fallback) ? [...fallback] : fallback
  return field
}

export function validateQuestion(request, messageId, expiresAt) {
  if (!record(request) || typeof request.elicitationId !== 'string' || !uuid.test(request.elicitationId) ||
      (expiresAt !== undefined && (!Number.isSafeInteger(expiresAt) || expiresAt <= 0))) reject()
  if (Object.hasOwn(request, 'reviewId')) reject('Review and publishing requests require the full Chat UI.')
  const { elicitationId, source, mode, message, server } = request
  const assistant = source === 'assistant'
  if (source !== undefined && !assistant) reject()
  const question = {
    elicitationId, messageId: label(messageId, 256), mode, server: assistant && server === '' ? '' : label(server, 256),
    message: label(message, assistant ? 4000 : 2000), fields: [], warnings: []
  }
  if (assistant) question.source = source
  if (expiresAt !== undefined) question.expiresAt = expiresAt
  if (mode === 'url') {
    if (assistant || (request.fields !== undefined && (!Array.isArray(request.fields) || request.fields.length))) reject()
    return { ...question, ...linkInfo(request.url) }
  }
  const { fields } = request
  if (mode !== 'form' || request.url !== undefined || !Array.isArray(fields) ||
      !fields.length || fields.length > (assistant ? 4 : 32)) reject()
  const names = new Set()
  for (const item of fields) {
    const field = readField(item, assistant)
    if (names.has(field.name)) reject()
    names.add(field.name)
    question.fields.push(field)
  }
  return question
}

// As in pendingQuestion.ts, older questions remain reachable. A reader can
// be following a sibling branch: its overlay only belongs to a matching id.
// Match resolutions across the path even if a reconnect repeats the request.
export function pendingQuestions(path, overlay = null, now = Date.now()) {
  if (!Array.isArray(path) || !Number.isFinite(now)) return []
  const open = new Map()
  const closed = new Set()
  for (const message of path) {
    if (message?.from !== 'assistant') continue
    const extra = overlay?.id === message.id && overlay?.from === 'assistant' ? overlay : null
    let updates = Array.isArray(message.updates) ? message.updates : []
    if (Array.isArray(extra?.updates) && extra.updates !== updates) updates = updates.concat(extra.updates)
    if (!updates.some(u => u?.type === 'elicitation')) continue
    const ended = message.interrupted || extra?.interrupted ||
      isTurnEnded({ from: 'assistant', updates: updates.filter(record) })
    for (const update of updates) {
      if (update?.type !== 'elicitation') continue
      if (update.subtype === 'resolved') {
        closed.add(update.elicitationId)
        continue
      }
      if (update.subtype !== 'request') continue
      const id = update.request?.elicitationId
      if (closed.has(id)) continue
      try {
        const question = validateQuestion(update.request, message.id, update.expiresAt)
        if (ended || question.expiresAt <= now) closed.add(id)
        else if (!open.has(id)) open.set(id, question)
        else if (JSON.stringify(open.get(id)) !== JSON.stringify(question)) closed.add(id)
      } catch (error) {
        if (error.code !== 'CHAT_ELICITATION') throw error
        closed.add(id)
      }
    }
  }
  return Array.from(open.values()).filter(q => !closed.has(q.elicitationId))
}

export function pendingQuestion(path, overlay, now) {
  return pendingQuestions(path, overlay, now)[0] ?? null
}

// Use indices for editing. Server field names only become keys in the
// validated wire payload. Keep an untouched optional checkbox distinct
// from a user explicitly choosing false.
export function initialAnswers(question) {
  const { fields, elicitationId } = validateQuestion(question, question?.messageId, question?.expiresAt)
  return fields.map(field => {
    let value = field.default ?? ''
    if (field.kind === 'boolean') value = field.default ?? false
    else if (field.kind === 'select' && field.multiple) value = [...(field.default ?? [])]
    else if (field.kind === 'number') value = String(value)
    else if (value && ['date', 'date-time'].includes(field.format)) value = forDateInput(value, field.format)
    return { elicitationId, name: field.name, value, other: '', touched: false }
  })
}

function rowAt(question, rows, index) {
  const field = question?.fields?.[index]
  const row = rows?.[index]
  if (!field || !Array.isArray(rows) || rows.length !== question.fields.length ||
      row?.elicitationId !== question.elicitationId || row.name !== field.name || typeof row.touched !== 'boolean') {
    reject('This question changed. Open it again.')
  }
  return row
}

function selections(field, value, index) {
  if (field.multiple !== Array.isArray(value)) reject('Invalid selection.', index)
  const picked = field.multiple ? value : value === '' ? [] : [value]
  if (picked.length > field.maxItems) reject('Choose fewer options.', index)
  if (new Set(picked).size !== picked.length || picked.some(v =>
    !(field.allowOther && v === OTHER) && !field.options.some(option => option.value === v))) {
    reject('Choose an available option.', index)
  }
  return picked
}

function updateRow(rows, index, patch) {
  const next = rows.slice()
  next[index] = { ...rows[index], ...patch, touched: true }
  return next
}

export function changeAnswer(question, rows, index, value) {
  rowAt(question, rows, index)
  const field = question.fields[index]
  if (field.kind === 'select') selections(field, value, index)
  else if (field.kind === 'boolean') {
    if (typeof value !== 'boolean') reject('Choose yes or no.', index)
  } else text(value, maxAnswer, index)
  return updateRow(rows, index, { value: Array.isArray(value) ? [...value] : value })
}

export function chooseOption(question, rows, index, option) {
  const field = question.fields[index]
  const { value } = rowAt(question, rows, index)
  if (field.kind !== 'select' || !option) reject('Choose an available option.', index)
  const picked = selections(field, value, index)
  const next = field.multiple ? (picked.includes(option) ? picked.filter(v => v !== option) : [...picked, option]) : option
  return changeAnswer(question, rows, index, next)
}

export function changeOther(question, rows, index, value) {
  const row = rowAt(question, rows, index)
  const field = question.fields[index]
  if (!field.allowOther || !selections(field, row.value, index).includes(OTHER)) reject('Select Other first.', index)
  return updateRow(rows, index, { other: text(value, MAX_OTHER_CHARS, index) })
}

function timestamp(value, index) {
  // A native text input can contain impossible dates that Date silently
  // rolls into another month. Check the calendar day before conversion.
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/.exec(value)
  const parsed = new Date(value)
  if (!match || !Number.isFinite(parsed.getTime()) || !Number.isFinite(Date.parse(match[1])) ||
      !new Date(match[1]).toISOString().startsWith(match[1])) reject('Enter a valid date and time.', index)
  return parsed.toISOString()
}

function answerValue(field, row, index) {
  const { value } = row
  if (field.kind === 'boolean') {
    if (typeof value !== 'boolean') reject('Choose yes or no.', index)
    return field.required || field.default !== undefined || row.touched ? value : undefined
  }
  if (field.kind === 'select') {
    const picked = selections(field, value, index)
    const resolved = picked.map(v => {
      if (v !== OTHER) return v
      const other = text(row.other, MAX_OTHER_CHARS, index).trim()
      if (!other) reject('Enter your own answer or choose another option.', index)
      return other
    })
    // minItems applies when an optional field is supplied. Clearing the
    // last choice omits the field instead of sending an invalid empty list.
    if (field.multiple && (resolved.length || field.required)) return resolved
    return resolved[0]
  }
  if (!text(value, maxAnswer, index)) return
  if (field.kind === 'number') {
    const number = Number(value)
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(number) ||
        (field.integer && !Number.isSafeInteger(number))) {
      reject(field.integer ? 'Enter a safe whole number.' : 'Enter a finite number.', index)
    }
    return number
  }
  return field.format === 'date-time' ? timestamp(value, index) : value
}

export function answerQuestion(question, rows, action, now = Date.now()) {
  const { elicitationId, mode, fields, expiresAt } = validateQuestion(question, question?.messageId, question?.expiresAt)
  if (!Number.isFinite(now) || expiresAt <= now) reject('This request has expired.')
  if (!['accept', 'decline', 'cancel'].includes(action)) reject('Choose how to answer.')
  const payload = { elicitationId, action }
  if (action !== 'accept' || mode === 'url') return payload
  const content = Object.create(null)
  for (const [i, field] of fields.entries()) {
    const value = answerValue(field, rowAt(question, rows, i), i)
    if (value !== undefined) content[field.name] = value
  }
  // Use the deployed server's validator, including the aggregate character
  // budget and the single off-list choice allowed per multi-select.
  let result
  try { result = validateElicitationContent(fields, content) }
  catch { reject('Enter a valid answer.') }
  if (!result.ok) {
    const index = fields.findIndex(field => result.error.startsWith('"' + field.name + '" '))
    reject(result.error, index < 0 ? undefined : index)
  }
  return { ...payload, content: result.content }
}
