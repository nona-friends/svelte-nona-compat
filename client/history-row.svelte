<script>
  import { historyTitle, historyDetail, historyGroup } from './history.js'
  let { item, number, current, busy, readOnly, open, remove } = $props()
  let group = $derived(historyGroup(item))
</script>

<section hidden={!item}>
  <div>
    <p>{(current && current === item?.id ? 'Current · ' : '') + historyTitle(item)}</p>
    <p class="hint">{(group ? group + '   ·   ' : '') + historyDetail(item)}</p>
  </div>
  <button class="compact" disabled={busy || !item} onclick={() => open(item)}>{'Open ' + number}</button>
  <button class="compact" disabled={busy || !item || readOnly || !!item?.shared}
    onclick={() => remove(item)}>{'Delete ' + number}</button>
</section>
