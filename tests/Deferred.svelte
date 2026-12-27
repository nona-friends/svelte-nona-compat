<script>
  let { title = 'Initial', onDispose } = $props()
  $effect(() => () => onDispose())
  let value = $state(title)
  async function load() {
    value = 'Loading'
    await Promise.resolve()
    value = 'Received'
  }
</script>
<div>
  <button onclick={load}>Load</button>
  <textarea readonly aria-label="Result" value={value}></textarea>
  <button disabled>Unavailable</button>
</div>
