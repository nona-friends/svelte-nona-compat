import { caption } from './display.js'

// A tool can send thousands of progress events. Keep one row per call and
// project only visible text, never raw arguments, reasoning, files or metadata.
const maxCalls = 24
const credentials = /(?:token|secret|passw(?:or)?d|api[-_]?key|credential|authorization|cookie)s?["']?\s*[:=]|\bbearer\s+|\b(?:hf_|github_pat_|ghp_|gho_|sk-)[\w-]{8,}|:\/\/[^\s/]+@/i
const secretFlag = /(?:^|\s)--?[\w-]*(?:token|secret|passw(?:or)?d|api[-_]?key|credential)s?\s/i

function preview(value) {
  if (typeof value !== 'string') return ''
  // ToolUpdate.svelte also strips the reader's private marker line.
  const text = value.slice(0, 1024).split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith('[paper-reader]')).join(' ')
    .replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').trim()
  if (credentials.test(text) || secretFlag.test(text)) return '[redacted]'
  return caption(text)
}

function describe(call, detailed, state) {
  const { result, error, progress, eta } = call
  const name = call.name || 'unnamed'
  let status = 'running'
  let detail = ''
  if (error || result?.status === 'error') {
    status = 'failed'
    if (detailed) {
      const text = preview(error ? error.message : result.display === true && result.message)
      if (text) detail = 'Error · ' + text
    }
  } else if (result) {
    status = 'completed'
    if (detailed && result.display === true && Array.isArray(result.outputs)) {
      const outputs = result.outputs.slice(0, 2).map(output => preview(output?.text)).filter(Boolean)
      const lines = outputs.map(text => 'Result · ' + text)
      if (result.outputs.length > 2) lines.push('More outputs omitted')
      detail = lines.join('\n')
    }
  } else if (state && state !== 'running') {
    status = state === 'waiting' || state === 'awaiting_input' ? 'waiting' : 'no result'
  } else if (progress) {
    status = String(progress.progress)
    if (Number.isFinite(progress.total) && progress.total > 0) status += ' / ' + progress.total
    // Progress messages can contain complete nested calls and their arguments.
  } else if (detailed && eta !== undefined) {
    detail = 'ETA · ' + eta
  }
  return 'Tool · ' + name + ' · ' + status + (detail ? '\n' + detail : '')
}

export function formatTools(updates, detailed = false) {
  if (!Array.isArray(updates)) return ''
  const calls = new Map()
  let omitted = false
  let turn, legacy
  for (const update of updates) {
    if (update?.type === 'turnState') turn = update.state
    if (update?.type === 'finalAnswer') legacy = 'done'
    if (update?.type === 'status') {
      if (update.status === 'started') legacy = 'running'
      if (update.status === 'finished' || update.status === 'error') legacy = 'done'
    }
    if (update?.type !== 'tool') continue
    const { uuid, subtype, result } = update
    if (typeof uuid !== 'string' || !uuid || uuid.length > 256) continue
    const call = calls.get(uuid) || {}
    if (subtype === 'call' && typeof update.call?.name === 'string') {
      call.name = preview(update.call.name)
    } else if (subtype === 'progress' && Number.isFinite(update.progress) && update.progress >= 0) {
      call.progress = update
    } else if (subtype === 'eta' && Number.isFinite(update.eta) && update.eta >= 0) {
      call.eta = update.eta
    } else if (subtype === 'error' && typeof update.message === 'string') {
      call.error = update
    } else if (subtype === 'result' && (result?.status === 'success' || result?.status === 'error')) {
      // A capped saved transcript may start with the result alone.
      if (!call.name) call.name = preview(result.call?.name)
      if (call.result?.status !== 'error') call.result = result
    } else continue
    calls.set(uuid, call)
    if (calls.size > maxCalls) {
      calls.delete(calls.keys().next().value)
      omitted = true
    }
  }
  const lines = omitted ? ['Earlier tools omitted'] : []
  for (const call of calls.values()) lines.push(describe(call, detailed === true, turn ?? legacy))
  return lines.join('\n')
}
