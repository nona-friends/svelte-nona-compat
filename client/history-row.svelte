<script>
  import { historyTitle, historyDetail, historyGroup } from './history.js'
  let { item, number, current, busy, readOnly, open, remove, messages = false } = $props()
  let row = $derived(messages ? item?.row : item)
  let group = $derived(historyGroup(row))
</script>

<section hidden={!item}>
  <div>
    <p>{(current && current === row?.id ? 'Current · ' : '') + historyTitle(row) +
      (messages && item ? '   ·   ' + (item.from === 'user' ? 'You' : 'Assistant') + '   ·   #' + item.number +
      '   ·   ' + row.id : '')}</p>
    <p class="hint">{messages ? item?.excerpt ?? '' : (group ? group + '   ·   ' : '') + historyDetail(row)}</p>
  </div>
  <button class="compact" disabled={busy || !item} onclick={() => open(item)}>{'Open ' + number}</button>
  <button class="compact" hidden={messages} disabled={busy || !item || messages || readOnly || !!item?.shared}
    onclick={() => remove(item)}>{'Delete ' + number}</button>
</section>
