import { caption, chunk, chunkSize } from './display.js'
import { supportsTools } from './tools.js'

// The pinned directory tokenizes IDs and names the same way. Preserve
// server order, including the router in its preferred first position.
export const cardsPerPage = 4
const normalize = value => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ')

export function modelPage(models, query, offset) {
  const tokens = normalize(query).trim().split(/\s+/).filter(Boolean)
  const rows = models.filter(model => {
    if (model.unlisted) return false
    const haystack = normalize([model.id, model.name, model.displayName].join(' '))
    return tokens.every(token => haystack.includes(token))
  })
  const last = Math.floor(Math.max(0, rows.length - 1) / cardsPerPage) * cardsPerPage
  const first = Math.min(last, Math.max(0, offset))
  const items = rows.slice(first, first + cardsPerPage)
  return { first, last, items, summary: rows.length ? (first + 1) + '–' + (first + items.length) + ' of ' + rows.length
    : models.length ? 'No matching models' : 'No models available' }
}

export function modelName(model) {
  return caption(model?.displayName) || caption(model?.name) || caption(model?.id)
}

function preference(settings, key, model) {
  const values = settings?.[key]
  if (values && Object.hasOwn(values, model.id)) return values[model.id]
}

export function capabilities(model, settings) {
  if (!model) return ''
  const image = preference(settings, 'multimodalOverrides', model) ?? model.multimodal
  const reasoning = preference(settings, 'reasoningOverrides', model) ?? model.supportsReasoning
  const state = value => value === true ? 'On' : 'Off'
  return 'Tools · ' + state(supportsTools(model, settings?.toolsOverrides)) +
    '    Images · ' + state(image) + '    Reasoning · ' + state(reasoning)
}

// src/lib/utils/shownProvider.ts hides a model's default for an explicit
// auto choice. An Omni route has no single provider of its own.
export function providerLabel(model, settings) {
  if (!model) return ''
  if (model.isRouter) return 'Router'
  const choice = preference(settings, 'providerOverrides', model) || model.defaultProvider
  return 'Provider · ' + (choice === 'auto' ? 'Automatic' : caption(choice) || 'Server default')
}

export function modelDescription(model, settings) {
  if (!model) return ''
  const listed = new Set((model.providers ?? []).map(entry => caption(entry.provider)).filter(Boolean))
  const formats = (model.multimodalAcceptedMimetypes ?? []).map(caption).filter(Boolean)
  const artifacts = preference(settings, 'artifactsOverrides', model) ?? model.supportsArtifacts
  const lines = [
    model.isRouter ? 'Routes each message to a compatible model.' : '',
    caption(model.description),
    'Providers · ' + (listed.size ? [...listed].join(', ') : 'No provider list published'),
    formats.length ? 'Image formats · ' + formats.join(', ') : '',
    'Artifacts · ' + (artifacts === true ? 'On' : 'Off'),
    model.modelUrl ? 'Model page · ' + caption(model.modelUrl) : '',
    model.websiteUrl ? 'Website · ' + caption(model.websiteUrl) : '',
    model.datasetName ? 'Dataset · ' + caption(model.datasetName) : ''
  ]
  for (const key of ['max_tokens', 'temperature', 'top_p', 'top_k', 'truncate']) {
    const value = model.parameters?.[key]
    if (Number.isFinite(value)) lines.push(key + ' · ' + value)
  }
  const text = lines.filter(Boolean).join('\n')
  return chunk(text, 0) + (text.length > chunkSize ? '…' : '')
}

// A model absent from the public index may have just become available.
// Only a 404 confirms absence. Never use a network failure as consent to
// replace the pinned model, or silently substitute the first listed ID.
export async function checkMissingModel(client, models, chat, signal) {
  const id = chat?.model
  if (!id || models.some(model => model.id === id)) return null
  try {
    const detail = await client.modelDetails(id, signal)
    return { id, detail }
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    return { id, unavailable: error.status === 404 }
  }
}
