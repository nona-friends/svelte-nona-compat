<script>
  let { first, second, addShortcut } = $props()
  let selection = $state(1)
  let hidden = $state(false)
  $effect(() => addShortcut(0xff1b, 0, event => {
    if (event.keyval === 0xff1b) selection = 0
  }))
</script>

<div class="workspace">
  <img src={selection === 1 ? first : selection === 2 ? second : ''}
    alt={selection === 1 ? 'Sunrise' : 'Sunset'} fit="contain" width="fill"
    height={selection === 1 ? 180 : 240} hidden={hidden} />
  <button onclick={() => selection = 2}>Next image</button>
  <button onclick={() => hidden = !hidden}>Toggle image</button>
</div>
