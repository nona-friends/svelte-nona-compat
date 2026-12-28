<script>
  import { OTHER, initialAnswers, changeAnswer, chooseOption, changeOther, answerQuestion } from './elicitation.js'
  import { caption } from './display.js'

  let { question, sending, notes, submit, close, addShortcut } = $props()
  let rows = $state.raw([])
  let index = $state(0)
  let slot = $state(0)
  let error = $state('')
  let review = $state.raw(null)
  let fields = $derived(question?.fields || [])
  let field = $derived(fields[index])
  let row = $derived(rows[index])
  let count = $derived((field?.options?.length || 0) + (field?.allowOther ? 1 : 0))
  let option = $derived(field?.options?.[slot])
  let other = $derived(!!field?.allowOther && slot === field?.options?.length)
  let picked = $derived(Array.isArray(row?.value) ? row.value : [row?.value])
  let checked = $derived(!!field && picked.includes(other ? OTHER : option?.value))
  let url = $derived(question?.mode === 'url')
  let description = $derived(details(question, field, option, other, review))

  $effect(() => {
    const current = question
    rows = current ? initialAnswers(current) : []
    index = slot = 0
    review = null
    error = ''
  })
  $effect(() => {
    if (!question || !addShortcut || sending) return
    return addShortcut(0xff1b, 0, () => { if (review) review = null; else close() })
  })
  function details(q, item, choice, alternative, confirm) {
    if (!q) return ''
    const lines = [q.source === 'assistant' ? 'Assistant' : 'Tool server · ' + q.server, '', q.message]
    if (q.mode === 'url') lines.push('', 'Destination · ' + q.host, q.url, ...q.warnings,
      '', 'No address opens automatically. Only confirm after you have completed the requested action.')
    if (confirm) {
      lines.push('', 'Action · ' + confirm.action)
      if (confirm.content) lines.push('', JSON.stringify(confirm.content, null, 2))
    } else if (item) {
      lines.push('', item.title || item.name)
      if (item.description) lines.push(item.description)
      if (choice) lines.push('', choice.label, choice.description || '')
      if (alternative) lines.push('', 'Other · Enter an alternative answer below.')
    }
    return lines.join('\n')
  }
  function go(position) {
    index = position
    slot = 0
    error = ''
  }
  function update(action, value) {
    if (sending || !question) return
    try { rows = action(question, rows, index, value); error = '' }
    catch (e) { error = e.message }
  }
  function validate(action) {
    if (sending || !question) return
    try {
      const payload = answerQuestion(question, rows, action)
      if (JSON.stringify(payload).length > 48000) throw new Error('Shorten the answers before reviewing.')
      review = payload
      error = ''
    } catch (e) {
      if (Number.isInteger(e.field)) go(e.field)
      error = e.message
    }
  }
  function confirm() {
    if (sending || !review || !question) return
    try { submit(question, answerQuestion(question, rows, review.action)) }
    catch (e) { error = e.message; review = null }
  }
  function hint(item) {
    if (!item) return ''
    const range = item.kind === 'number' ? [item.minimum, item.maximum] :
      item.kind === 'string' ? [item.minLength, item.maxLength] : [item.minItems, item.maxItems]
    const kind = item.kind === 'select' ? item.multiple ? 'Select one or more' : 'Select one'
      : item.integer ? 'Whole number' : item.format || item.kind
    return (item.required ? 'Required' : 'Optional') + '   ·   ' + kind +
      (range[0] != null ? '   ·   Min ' + range[0] : '') + (range[1] != null ? '   ·   Max ' + range[1] : '')
  }
</script>

<div class="workspace" hidden={!question}>
  <section class="toolbar">
    <p class="heading">{review ? 'Review your answer' : url ? 'Link request' : 'Request for input'}</p>
    <button disabled={sending} onclick={close}>Back to chat</button>
  </section>
  <p class="hint">{caption(error || notes || 'The requesting service will receive your response. Do not enter passwords or private keys.')}</p>
  <textarea readonly aria-label="Request details" value={description}></textarea>
  <div hidden={!!review || url}>
    <section>
      <p>{'Field ' + (index + 1) + ' of ' + fields.length + '   ·   ' + caption(field?.title || field?.name)}</p>
      <button class="compact" disabled={!index} onclick={() => go(index - 1)}>Prior field</button>
      <button class="compact" disabled={index + 1 >= fields.length} onclick={() => go(index + 1)}>Next field</button>
    </section>
    <p class="hint">{hint(field)}</p>
    <div hidden={!field || field.kind === 'select' || field.kind === 'boolean'}>
      <textarea aria-label="Your answer" value={typeof row?.value === 'string' && !count ? row.value : ''}
        oninput={e => update(changeAnswer, e.target.value)}></textarea>
    </div>
    <section hidden={field?.kind !== 'boolean'}>
      <p>{row?.touched || field?.required || field?.default !== undefined ? (row?.value ? 'Yes' : 'No') : 'Not specified'}</p>
      <button onclick={() => update(changeAnswer, true)}>Choose yes</button>
      <button onclick={() => update(changeAnswer, false)}>Choose no</button>
    </section>
    <div hidden={!count}>
      <section>
        <p>{(slot + 1) + ' of ' + count + '   ·   ' + (other ? 'Other' : caption(option?.label))}</p>
        <button class="compact" disabled={!slot} onclick={() => slot = slot - 1}>Prior option</button>
        <button class="compact" disabled={slot + 1 >= count} onclick={() => slot = slot + 1}>Next option</button>
        <button disabled={checked && !field?.multiple} onclick={() => update(chooseOption, other ? OTHER : option.value)}>
          {checked ? field?.multiple ? 'Unselect' : 'Selected' : 'Select option'}
        </button>
      </section>
      <section hidden={!other || !checked}>
        <p>Other answer</p>
        <input aria-label="Other answer" value={row?.other || ''} oninput={e => update(changeOther, e.target.value)} />
      </section>
    </div>
    <section>
      <button class="compact" onclick={() => { const copy = rows.slice(); copy[index] = initialAnswers(question)[index]; rows = copy; go(index) }}>Reset field</button>
      <p class="hint">Review all fields before sending.</p>
    </section>
  </div>
  <section hidden={!!review}>
    <button onclick={() => validate('accept')}>{url ? 'Mark complete' : 'Review answer'}</button>
    <button onclick={() => validate('decline')}>Decline</button>
    <button onclick={() => validate('cancel')}>Dismiss</button>
    <p class="hint">Each action asks for confirmation.</p>
  </section>
  <section hidden={!review}>
    <button disabled={sending} onclick={confirm}>{sending ? 'Submitting…' : review?.action === 'accept' ? 'Submit answer' : review?.action === 'decline' ? 'Confirm decline' : 'Confirm dismiss'}</button>
    <button disabled={sending} onclick={() => { review = null; error = '' }}>Go back</button>
    <p class="hint">Only the information shown above will be submitted as your answer.</p>
  </section>
</div>
