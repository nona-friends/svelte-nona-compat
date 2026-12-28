<script>
  let secret = $state('dummy-initial')
</script>

<div>
  <input type="password" aria-label="Private field" value={secret}
    oninput={event => secret = event.target.value} />
  <p>{secret ? 'Filled' : 'Empty'}</p>
  <button onclick={() => secret = ''}>Clear field</button>
</div>
