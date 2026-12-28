# Test both kinds of parked turn and a form that blocks a live producer.
unset NONA_CHAT_COOKIE NONA_CHAT_TOKEN
touch "$tmp/start-questions"
launch questions --server "$base"
click Connect
expect "Route request $nonce"
expect 'Input requested · Trails'
input 'keep this draft' 'Message'
click 'View request'
expect 'Plan a short route.'
click 'Review answer'
expect '"city" is required'
input 'Lisbon' 'Your answer'
click 'Next field'
expect 'Forest'
click 'Next option'
expect 'Coast'
click 'Next option'
expect 'Other'
click 'Select option'
expect 'Other answer'
input 'River' 'Other answer'
click 'Next field'
expect 'Guide'
click 'Choose yes'
expect 'Yes'
capture questions-route
click 'Review answer'
expect 'Review your answer'
expect 'River'
capture questions-review
click 'Submit answer'
expect "Route saved $nonce"
expect 'keep this draft'
close_app

# The same chat is now resolved. A reconnect must not claim the call twice.
touch "$tmp/start-questions"
launch questions-restored --server "$base"
click Connect
expect "Route saved $nonce"
click 'Older chat'
expect "Planning request $nonce"
expect 'Input requested · Assistant'
click 'View request'
expect 'Which direction?'
capture questions-assistant
after=$(wc -l <"$events")
xdotool key --clearmodifiers Escape
expect 'Input requested · Assistant'
click 'View request'
expect 'Which direction?'
click Decline
expect 'Confirm decline'
click 'Confirm decline'
expect "Planning declined $nonce"
expect 'Reply received'

click 'Older chat'
expect "Calendar request $nonce"
click 'View request'
expect "$base/no-navigation"
expect 'This link is not encrypted.'
capture questions-link
click Dismiss
expect 'Confirm dismiss'
click 'Confirm dismiss'
expect "Link dismissed $nonce"
expect 'Reply received'

input 'Ask again' Message
click 'Send message'
expect 'Input requested · Calendar'
click 'View request'
expect 'Continue this check?'
click 'Choose yes'
expect 'Yes'
click 'Review answer'
expect 'Submit answer'
click 'Submit answer'
expect "Live accepted $nonce"
expect 'Reply received'
capture questions-live

# The answer was saved before the first continuation returned 503. Only
# another explicit confirmation after Refresh can obtain a fresh receipt.
click 'Older chat'
expect "Archive request $nonce"
for attempt in first second; do
  expect 'Input requested · Archive'
  click 'View request'
  expect 'Include the route map?'
  click 'Choose yes'
  expect 'Yes'
  click 'Review answer'
  expect '"map": true'
  click 'Submit answer'
  if [[ $attempt == first ]]; then
    expect 'Chat UI HTTP 503'
    expect 'Refresh before retrying'
    [[ $(tail -1 "$tmp/questions-calls") == recovery-503 ]]
    click 'Refresh'
  fi
done
expect "Map archived $nonce"
expect 'Reply received'
click 'Refresh'
expect "Map archived $nonce"
expect 'Conversation loaded'
close_app
diff -u <(printf '%s\n' connect parked-follow accept resume connect ask-follow decline ask-finished \
  url-follow dismiss url-finished live confirm live-finished \
  recovery-accept recovery-503 recovery-refresh recovery-conflict recovery-resumed) "$tmp/questions-calls"
test ! -e "$tmp/failed"
echo 'PASS GTK validation, alternative answer, 409, single continuation, assistant SSE, URL dismissal, live input and recovery after 503'
