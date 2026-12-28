# Trace is restricted to the synthetic loopback service. A one-use marker
# lets the two traced processes obtain the fixture profile at first Connect.
# Between them, the normal packaged client must supply the actual cookie.
open_settings_guest() {
  touch "$tmp/issue-settings-cookie"
  launch "$1" --server "$base"
  click 'Connect'
  expect 'Field notes'
  test ! -e "$tmp/issue-settings-cookie"
  click 'Settings'
  expect 'Guest'
}

open_settings_guest preferences
edit_profile
expect 'local/second'
expect 'Answer in haiku'
expect 'Disable prompt'
expect 'Stream · Raw'
capture preferences
click 'Save settings'
expect 'Settings saved'
grep -Fq 'PASS preserved full settings snapshot 1' "$log/fixture.log"
close_app

# No marker is present here. An anonymous restart would receive HTTP 401.
unset NONA_CHAT_TOKEN
export NONA_CHAT_COOKIE="guest=$nonce"
open_client "$base" "$log/settings-restart.log"
wait_for_text 'Coastal path'
press_at 382 701
timeout 6 bash -c 'until grep -Fq "PASS persisted prompt chat in history" "$1"; do
  kill -0 "$2" || exit 1
  sleep .08
done' _ "$log/fixture.log" "$pid"
grep -Fq 'PASS new chat Persisted prompt' "$log/fixture.log"
close_client
unset NONA_CHAT_COOKIE

open_settings_guest reset-prompt
expect 'local/second'
expect 'Answer in haiku'
expect 'Disable prompt'
expect 'Stream · Raw'
click 'Reset prompt'
expect 'Use prompt'
click 'Save settings'
expect 'Settings saved'
grep -Fq 'PASS preserved full settings snapshot 2' "$log/fixture.log"
click 'New chat'
expect 'Model defaults'
grep -Fq 'PASS new chat Model defaults' "$log/fixture.log"
grep -Fq 'GET /fixture/api/v2/user ' "$log/fixture.log"
grep -Fq 'GET /fixture/api/v2/public-config ' "$log/fixture.log"
close_app
echo 'PASS guest settings, cookie restart, selected model, custom prompt and reset to model defaults'
