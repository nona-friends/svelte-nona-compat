<script>
  import { capabilities, modelName, providerLabel } from './models-view.js'
  import { caption } from './display.js'
  let { item, number, current, chosen, settings, busy, inspect } = $props()
</script>

<section class="toolbar" hidden={!item}>
  <div>
    <p>{modelName(item)}</p>
    <p class="hint">{caption(item?.id) + (item && current === item.id ? '   ·   Current chat' : '') +
      (item && chosen === item.id ? '   ·   New chats' : '')}</p>
    <p class="hint">{capabilities(item, settings) + '    ' + providerLabel(item, settings)}</p>
  </div>
  <button disabled={busy || !item} onclick={() => inspect(item)}>{'Details ' + number}</button>
</section>
