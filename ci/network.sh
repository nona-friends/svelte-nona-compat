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

# The fixture now refuses an anonymous login. Open the production client
# without trace and restore its guest identity using the supported cookie input.
source ci/window.sh
unset NONA_CHAT_TOKEN
export NONA_CHAT_COOKIE="guest=$nonce"
open_client "$base" "$log/restarted.log"
wait_for_text 'Coastal path'
press_at 216 129
wait_for_text 'Yesterday at the lighthouse'
press_at 216 129
wait_for_text "Café 🐝 from $nonce"
capture history
grep -Fq 'PASS supplied session on restart' "$log/fixture.log"
close_client
unset NONA_CHAT_COOKIE
