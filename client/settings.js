// Chat UI d5bc26d, src/lib/server/settingsValidation.ts. Settings POST
// defaults every editable field missing from the document. Billing fields
// and the two onboarding timestamps are optional and stay untouched on
// the server when omitted. Theme is a local preference in src/lib/switchTheme.ts.
const endpoint = '/api/v2/user/settings'
const boolean = value => typeof value === 'boolean'
const text = value => typeof value === 'string' && value.isWellFormed() && !value.includes('\0')
const label = value => text(value) && !!value.trim() && !/[\r\n]/.test(value)
const fields = {
  activeModel: label,
  streamingMode: value => value === 'raw' || value === 'smooth',
  directPaste: boolean,
  hapticsEnabled: boolean,
  shareConversationsWithModelAuthors: boolean
}
const maps = {
  customPrompts: text,
  customPromptsEnabled: boolean,
  hidePromptExamples: boolean,
  multimodalOverrides: boolean,
  toolsOverrides: boolean,
  artifactsOverrides: boolean,
  providerOverrides: label,
  reasoningOverrides: boolean,
  reasoningEffortOverrides: value => ['low', 'medium', 'high'].includes(value)
}

function reject(message = 'Invalid Chat UI settings.') {
  const error = new Error(message)
  error.code = 'CHAT_SETTINGS'
  throw error
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
}

function readMap(map, valid, partial = false) {
  if (!record(map)) reject()
  const result = {}
  for (const [key, value] of Object.entries(map)) {
    if (!label(key) || key === '__proto__' || (!valid(value) && !(partial && value === null))) reject()
    result[key] = value
  }
  return result
}

// Reject incomplete snapshots instead of filling in defaults that would
// reset another setting on the next POST. Copy maps before UI editing.
function snapshot(raw) {
  if (!record(raw)) reject()
  const result = {}
  for (const [key, valid] of Object.entries(fields)) {
    if (!valid(raw[key])) reject()
    result[key] = raw[key]
  }
  for (const [key, valid] of Object.entries(maps)) result[key] = readMap(raw[key], valid)
  return result
}

function changes(patch) {
  if (!record(patch)) reject()
  const result = []
  for (const [key, value] of Object.entries(patch)) {
    if (Object.hasOwn(fields, key)) {
      if (!fields[key](value)) reject()
      result.push({ key, value })
    } else if (Object.hasOwn(maps, key)) {
      for (const [model, setting] of Object.entries(readMap(value, maps[key], true))) {
        result.push({ key, model, value: setting === null ? undefined : setting })
      }
    } else reject('Unsupported Chat UI setting.')
  }
  return result
}

function get(settings, { key, model }) {
  if (model === undefined) return settings[key]
  return Object.hasOwn(settings[key], model) ? settings[key][model] : undefined
}

// src/routes/+page.svelte sends an empty string when disabled. An omitted
// preprompt instead lets POST /conversation use the model's default.
export function preprompt(settings, id) {
  const enabled = settings?.customPromptsEnabled
  if (enabled && Object.hasOwn(enabled, id) && enabled[id] === false) return ''
  const prompts = settings?.customPrompts
  if (!prompts || !Object.hasOwn(prompts, id)) return undefined
  if (!text(prompts[id])) reject('Invalid custom prompt.')
  return prompts[id]
}

export function settingsApi(request, unpack, readOnly) {
  let last
  let busy = false
  let needsReload = false
  let huggingChat

  async function read(signal) {
    const settings = snapshot(unpack(await request(endpoint, signal)))
    if (signal?.aborted) throw signal.reason
    return settings
  }
  function loaded(settings) {
    last = settings
    needsReload = false
    return snapshot(settings)
  }

  return {
    async account(signal) {
      const response = await request('/api/v2/user', signal)
      if (response?.json === null) return null
      const user = unpack(response)
      if (typeof user.id !== 'string' || !/^[0-9a-f]{24}$/i.test(user.id) ||
          (user.username != null && user.username !== '' && !label(user.username))) reject('Invalid Chat UI account.')
      return { id: user.id, username: user.username ?? '', ...(typeof user.isAdmin === 'boolean' ? { isAdmin: user.isAdmin } : {}) }
    },
    async isHuggingChat(signal) {
      const config = unpack(await request('/api/v2/public-config', signal))
      if (typeof config.PUBLIC_APP_ASSETS !== 'string') reject('Invalid Chat UI configuration.')
      huggingChat = config.PUBLIC_APP_ASSETS === 'huggingchat'
      return huggingChat
    },
    async providers(id, signal) {
      if (!label(id)) reject('Invalid model ID.')
      const parts = id.split('/')
      if (parts.length > 2 || parts.some(s => !s || s === '.' || s === '..' || s.includes('\\'))) {
        reject('Invalid model ID.')
      }
      const path = parts.map(part => encodeURIComponent(part)).join('/')
      const detail = unpack(await request('/api/v2/models/' + path, signal))
      const list = detail.providers ?? []
      if (detail.id !== id || !Array.isArray(list) || !list.every(item => label(item?.provider))) {
        reject('Invalid model providers.')
      }
      return Array.from(new Set(list.map(item => item.provider)))
    },
    async settings(signal) {
      if (busy) reject('A settings request is in progress.')
      busy = true
      try {
        return loaded(await read(signal))
      } finally {
        busy = false
      }
    },
    async saveSettings(patch, signal) {
      if (readOnly) reject('A Chat UI session is required for writes.')
      if (busy) reject('A settings request is in progress.')
      if (needsReload) reject('Reload settings before saving again.')
      const edits = changes(patch)
      busy = true
      try {
        // No conditional-write API. Compare only the edited keys, merge
        // them into a fresh GET, then verify what the server actually kept.
        const current = await read(signal)
        let changed = false
        for (const edit of edits) {
          const { key, model, value } = edit
          const previous = get(current, edit)
          if (previous === value) continue
          if (last && get(last, edit) !== previous) {
            needsReload = true
            reject('Settings changed elsewhere. Reload before saving.')
          }
          if (huggingChat && ['toolsOverrides', 'multimodalOverrides', 'reasoningOverrides'].includes(key)) {
            reject('The provider manages this setting on HuggingChat.')
          }
          if (model === undefined) current[key] = value
          else if (value === undefined) delete current[key][model]
          else current[key][model] = value
          changed = true
        }
        if (!changed) return loaded(current)
        // Never replay a POST or undo it with stale data after a timeout.
        // Keep the last verified copy until an explicit reload or readback.
        needsReload = true
        await request(endpoint, signal, {
          method: 'POST', body: JSON.stringify(current), allowEmpty: true
        })
        const saved = await read(signal)
        if (!edits.every(edit => get(saved, edit) === edit.value)) {
          reject('The server did not retain all changes. Reload settings.')
        }
        return loaded(saved)
      } finally {
        busy = false
      }
    }
  }
}
