base=$(cat "$tmp/url")
nonce=$(cat "$tmp/nonce")
launch live --server "$base"
click 'Connect'
expect 'Field notes'
expect 'Coastal path'
click 'Previous'
expect 'Forest path'
expect 'Observatory'
input 'a draft' 'Message'
click 'Older chat'
expect 'Yesterday at the lighthouse'
click 'Newer chat'
expect 'Observatory'
expect 'a draft'
click 'Next'
expect 'Coastal path'
capture branches
click 'Next model'
expect 'local/second'
click 'New chat'
expect 'Fresh thread'
input 'Hello server' 'Message'
click 'Send message'
expect 'Café 🐝'
expect 'Generating'
touch "$tmp/stream-visible"
expect 'Reply received'
expect "Café 🐝 from $nonce"
capture reply
input 'Pause here' 'Message'
click 'Send message'
expect 'Halfway'
click 'Cancel'
expect 'Stop acknowledged'
grep -Fq 'PASS stop signal' "$log/fixture.log"
grep -Fq 'PASS multipart and persisted turn' "$log/fixture.log"
close_app

launch reopened --server "$base"
click 'Connect'
expect 'Field notes'
click 'Older chat'
expect 'Older notes'
click 'Older chat'
expect 'Fresh thread'
expect "Café 🐝 from $nonce"
capture history
close_app
