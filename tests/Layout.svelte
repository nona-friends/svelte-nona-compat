<script>
  let { src, onDispose } = $props()
  let layout = $state('toolbar')
  $effect(() => () => onDispose())
</script>
<div class={layout}>
  <img {src} alt="Sample" />
  <input aria-label="Editor" />
  <button onclick={() => layout = 'workspace'}>Workspace</button>
  <button onclick={() => layout = 'flex'}>Row</button>
  <button onclick={() => layout = ''}>Plain</button>
</div>
