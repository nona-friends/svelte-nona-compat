<script>
  let { title = 'Initial', onDispose } = $props()
  $effect(() => () => onDispose())
  let value = $state(title)
  let settingsOpen = $state(false)
  async function load() {
    value = 'Loading'
    await Promise.resolve()
    value = 'Received'
  }
</script>
<div class="workspace">
  <div class="workspace" hidden={settingsOpen}>
    <button onclick={load}>Load</button>
    <textarea readonly aria-label="Result" value={value}></textarea>
    <button disabled>Unavailable</button>
    <input aria-label="Draft" value={value} oninput={event => value = event.target.value} />
    <button onclick={() => settingsOpen = true}>Settings</button>
  </div>
  <div class="workspace" hidden={!settingsOpen}>
    <textarea aria-label="Prompt" value={value} oninput={event => value = event.target.value}></textarea>
    <button hidden>Never visible</button>
    <button onclick={() => settingsOpen = false}>Back</button>
  </div>
</div>
