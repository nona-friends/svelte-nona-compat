base=$(cat "$tmp/url")
source ci/window.sh
nonce=$(cat "$tmp/nonce")
if [[ ${SCENARIO:-all} == questions ]]; then
  source ci/questions.sh
  return
fi
if [[ ${SCENARIO:-all} == preview ]]; then
  source ci/preview.sh
  return
fi
if [[ ${SCENARIO:-all} == account ]]; then
  source ci/account.sh
  return
fi
if [[ ${SCENARIO:-all} == search ]]; then
  source ci/search.sh
  return
fi
if [[ ${SCENARIO:-all} == sharing ]]; then
  source ci/sharing.sh
  return
fi
if [[ ${SCENARIO:-all} == replay ]]; then
  source ci/replay.sh
  return
fi
if [[ ${SCENARIO:-all} == models ]]; then
  source ci/models.sh
  return
fi
if [[ ${SCENARIO:-all} == history ]]; then
  source ci/history.sh
  return
fi
if [[ ${SCENARIO:-all} == downloads ]]; then
  source ci/downloads.sh
  return
fi
if [[ ${SCENARIO:-all} == settings ]]; then
  source ci/settings.sh
  return
fi
launch live --server "$base"
click 'Connect'
expect 'Field notes'
expect 'Coastal path'
click 'Load tools'
expect 'Tools are unavailable for this model.'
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
printf 'Small document · Казань 🐝' >"$tmp/note.txt"
after=$(wc -l <"$events")
select_attachment "$tmp/note.txt"
expect 'To send (1) · note.txt'
click 'Remove last'
expect 'Last attachment removed'
after=$(wc -l <"$events")
select_attachment "$tmp/note.txt"
expect 'To send (1) · note.txt'
click 'Newer chat'
expect 'Yesterday at the lighthouse'
click 'Older chat'
expect 'To send (1) · note.txt'
printf 'Changed after selection' >"$tmp/note.txt"
click 'Load tools'
expect '1 / 1 · weather'
click 'Enable tool'
expect 'Enabled for this conversation · weather'
input 'Hello server' 'Message'
click 'Send message'
expect 'Tool · weather · 1 / 2'
touch "$tmp/progress-visible"
expect 'Café 🐝'
expect 'Generating'
expect 'Tool · weather · completed'
touch "$tmp/stream-visible"
expect 'Reply received'
expect "Café 🐝 from $nonce"
expect 'Attachment · note.txt'
grep -Fq 'PASS attachment snapshot' "$log/fixture.log"
grep -Fq 'PASS MCP initialize, notifications/initialized, tools/list, tools/call' "$log/fixture.log"
weather=$(cat "$tmp/weather")
if grep -Fq "$weather" "$events"; then exit 1; fi
click 'Tool details'
expect "Result · $weather"
capture tool
click 'Hide details'
expect 'Tool details'
click 'Disable tool'
expect 'All tool servers disabled'
capture reply
input 'Fail here' 'Message'
click 'Send message'
expect 'Chat UI HTTP 503'
grep -Fq 'PASS tools disabled on next turn' "$log/fixture.log"
expect 'Refresh before retrying'
expect "Café 🐝 from $nonce"
click 'Refresh'
expect 'Conversation loaded'
expect 'Fail here'
input 'Pause here' 'Message'
click 'Send message'
expect 'Halfway'
click 'Cancel'
expect 'Stop acknowledged'
grep -Fq 'PASS stop signal' "$log/fixture.log"
grep -Fq 'PASS stop settled after refresh' "$log/fixture.log"
grep -Fq 'PASS multipart and persisted turn' "$log/fixture.log"
input 'Travel notes' 'Conversation title'
click 'Rename'
expect 'Conversation renamed'
click 'Refresh'
expect 'Travel notes'
input 'nowhere' 'Conversation title'
click 'Find title'
expect 'No matching conversations'
input 'NOTES' 'Conversation title'
click 'Find title'
expect 'Matching conversations · 3'
click 'Older chat'
expect 'Older notes'
click 'Older chat'
expect 'Travel notes'
expect 'Pause here'
click 'Retry reply'
expect 'Reply received'
expect "Second reply $nonce"
expect 'Pause here'
click 'Previous'
expect "Café 🐝 from $nonce"
click 'Prior turn'
expect 'Edit turn'
click 'Edit turn'
expect 'Send as branch'
click 'Cancel edit'
expect 'Pause here'
click 'Edit turn'
input 'Edited question' 'Message'
click 'Send as branch'
expect 'Reply received'
expect "Branch reply $nonce"
expect 'Attachment · note.txt'
grep -Fq 'PASS saved attachment reference' "$log/fixture.log"
expect 'Pause here'
capture edited
click 'Previous'
expect "Second reply $nonce"
click 'Later turn'
expect 'Retry reply'
click 'Previous'
expect "Café 🐝 from $nonce"
grep -Fq 'PASS rename' "$log/fixture.log"
grep -Fq 'PASS retry selected assistant' "$log/fixture.log"
grep -Fq 'PASS edit selected user' "$log/fixture.log"
close_app

# The fixture now refuses an anonymous login. Open the production client
# without trace and restore its guest identity using the supported cookie input.
unset NONA_CHAT_TOKEN
export NONA_CHAT_COOKIE="guest=$nonce"
touch "$tmp/restart"
open_client "$base" "$log/restarted.log"
wait_for_text 'Coastal path'
press_at 216 129
wait_for_text 'Yesterday at the lighthouse'
press_at 216 129
wait_for_text "Branch reply $nonce"
grep -Fq 'Attachment · note.txt' "$log/copied.txt"
press_at 98 579
wait_for_text "Second reply $nonce"
press_at 484 535
press_at 98 579
wait_for_text "Café 🐝 from $nonce"
grep -Fq 'Tool · weather · completed' "$log/copied.txt"
if grep -Fq "$weather" "$log/copied.txt"; then exit 1; fi
press_at 855 277
wait_for_text "Result · $weather"
test "$(grep -Fc 'PASS MCP initialize' "$log/fixture.log")" = 1
capture history
grep -Fq 'PASS supplied session on restart' "$log/fixture.log"
close_client
unset NONA_CHAT_COOKIE
if [[ ${SCENARIO:-all} == all ]]; then source ci/downloads.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/history.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/search.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/account.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/preview.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/questions.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/models.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/replay.sh; fi
if [[ ${SCENARIO:-all} == all ]]; then source ci/sharing.sh; fi
source ci/settings.sh
