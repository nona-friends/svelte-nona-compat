import assert from 'node:assert/strict'
import { capabilities, cardsPerPage, checkMissingModel, modelDescription, modelName, modelPage, providerLabel } from './models-view.js'

const ocean = {
  id: 'studio/ocean', name: 'studio/ocean-7B', displayName: 'Ocean Writer', description: 'Drafts and edits.',
  supportsTools: true, multimodal: false, supportsReasoning: true, supportsArtifacts: false,
  defaultProvider: 'alpha', providers: [{ provider: 'alpha' }, { provider: 'beta' }, { provider: 'alpha' }],
  multimodalAcceptedMimetypes: ['image/png'], parameters: { temperature: 0, max_tokens: 8192 },
  preprompt: 'not in public summary'
}
const rows = [
  { id: 'omni', isRouter: true, defaultProvider: 'internal' },
  { id: 'old', unlisted: true }, { id: 'org/one' }, { id: 'org/two' }, { id: 'org/three' },
  ocean, { id: 'team/hill', displayName: 'Hill Coder' }
]
const preferences = {
  toolsOverrides: { [ocean.id]: false }, multimodalOverrides: { [ocean.id]: true },
  reasoningOverrides: { [ocean.id]: false }, artifactsOverrides: { [ocean.id]: true },
  providerOverrides: { [ocean.id]: 'auto' }
}
const page = modelPage(rows, '', 0)
assert.equal(page.summary, '1–4 of 6')
assert.equal(page.last, cardsPerPage)
assert.equal(page.items.length, cardsPerPage)
assert.equal(page.items[0].id, 'omni')
assert.equal(modelPage(rows, '', cardsPerPage).items[0], ocean)
assert.equal(modelPage(rows, '  wriTer-7B   studio  ', cardsPerPage).items[0], ocean)
assert.equal(modelPage(rows, 'team/hill', 0).items[0].displayName, 'Hill Coder')
assert.equal(modelPage(rows, 'old', 0).summary, 'No matching models')
assert.equal(modelPage([], '', 0).summary, 'No models available')
assert.equal(modelName(ocean), 'Ocean Writer')
assert.equal(modelName({ id: 'fallback' }), 'fallback')
assert.equal(providerLabel(ocean), 'Provider · alpha')
assert.equal(providerLabel(ocean, preferences), 'Provider · Automatic')
assert.equal(providerLabel(rows[0], preferences), 'Router')
assert.equal(capabilities(ocean), 'Tools · On    Images · Off    Reasoning · On')
assert.equal(capabilities(ocean, preferences), 'Tools · Off    Images · On    Reasoning · Off')
const text = modelDescription(ocean, preferences)
assert.ok(text.includes('Providers · alpha, beta\n'))
assert.ok(text.includes('Image formats · image/png'))
assert.ok(text.includes('Artifacts · On'))
assert.ok(text.includes('temperature · 0'))
assert.ok(!text.includes(ocean.preprompt))
assert.equal(modelDescription(null), '')

const chat = { model: 'lab/archived' }
const signal = new AbortController().signal
const absent = status => ({
  async modelDetails(id, passed) {
    assert.equal(id, chat.model)
    assert.equal(passed, signal)
    const error = new Error('unavailable')
    error.status = status
    throw error
  }
})
assert.equal(await checkMissingModel(null, rows, { model: ocean.id }, signal), null)
assert.equal(await checkMissingModel(null, rows, null, signal), null)
assert.deepEqual(await checkMissingModel(absent(404), rows, chat, signal), { id: chat.model, unavailable: true })
for (const status of [401, 403, 429, 503]) {
  assert.deepEqual(await checkMissingModel(absent(status), rows, chat, signal), { id: chat.model, unavailable: false })
}
const detail = { id: chat.model, displayName: 'Restored model' }
assert.deepEqual(await checkMissingModel({ modelDetails: async () => detail }, rows, chat, signal),
  { id: chat.model, detail })
const abort = new AbortController()
const cancelling = { async modelDetails() { abort.abort(); throw new Error('cancelled') } }
await assert.rejects(checkMissingModel(cancelling, rows, chat, abort.signal), { name: 'AbortError' })
console.log('PASS Chat UI model search, provider display, capabilities and missing-model checks')
