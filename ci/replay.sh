# All turns and cookies here belong to the isolated replay fixture.
start_replay() {
  touch "$tmp/start-replay"
  launch "$1" --server "$base"
  click Connect
  expect "$2"
  test ! -e "$tmp/start-replay"
}
replay_once() {
  local view text
  view=$(awk '/^VIEW / { last=$0 } END { print last }' "$events")
  for text in "$@"; do
    if [[ "$view" != *"$text"* || "${view#*"$text"}" == *"$text"* ]]; then
      echo "Expected one '$text' in $view" >&2
      return 1
    fi
  done
}
replay_closed() {
  timeout 5 bash -c 'until test -e "$1"; do sleep .05; done' _ "$tmp/$1"
}

# The first process did not start this turn. Detaching the reader should
# close the socket, without sending a stop or a second generation POST.
replay_route="Route $nonce coastline"
start_replay replay-attach "$replay_route"
replay_once 'First question' 'Previous answer' 'Map a course' "Route $nonce" 'coastline'
close_app
replay_closed replay-detached
test "$(<"$tmp/replay-calls")" = 'GET Replay session 4'

# The next snapshot includes sequence 5. Sequence 6 is only in memory,
# so the subsequent reconnect must advance past the saved cursor.
start_replay replay-resume "$replay_route · 🐝"
input 'unsent replay draft' Message
expect 'unsent replay draft'
touch "$tmp/replay-drop"
expect "$replay_route · 🐝 onward"
replay_once 'Previous answer' 'Map a course' "Route $nonce" 'coastline' '🐝' 'onward'
capture replay
touch "$tmp/replay-finish"
expect 'Reply received'
test -e "$tmp/replay-pending"
expect "$replay_route · 🐝 onward · saved"
expect 'unsent replay draft'
replay_once 'Previous answer' 'Map a course' "Route $nonce" 'coastline' '🐝' 'onward'
grep -Fxq 'PASS replay readback Replay session 9' "$log/fixture.log"

# A rejected subscription stays closed until the user refreshes. Stop
# targets this remote turn without taking ownership of its generation.
click 'Older chat'
expect 'Chat UI HTTP 403'
expect "Music $nonce"
touch "$tmp/replay-authorized"
click Refresh
expect "Music $nonce playing"
click Stop
expect 'Stop acknowledged'
expect "Music $nonce paused"
replay_closed replay-stopped
grep -Fxq 'PASS replay stop without generation body' "$log/fixture.log"
grep -Fxq 'PASS replay readback Remote session 6' "$log/fixture.log"
click 'Newer chat'
expect "$replay_route · 🐝 onward · saved"
expect 'unsent replay draft'
click 'Older chat'
expect "Music $nonce paused"

# This time we own the POST. Gate its disconnect and the subsequent
# replay independently, and reject a duplicate message or uncleared draft.
input 'Find the quay' Message
click 'Send message'
expect 'Pier'
touch "$tmp/replay-post-drop"
expect 'Pier recovered'
replay_once 'Pause the music' "Music $nonce paused" 'Find the quay' 'Pier'
capture replay-post
touch "$tmp/replay-post-finish"
expect 'Reply received'
expect "Pier recovered $nonce"
replay_once 'Find the quay' 'Pier'
grep -Fxq 'PASS replay readback Remote session 4' "$log/fixture.log"
close_app

# Match every subscription and POST, including attempts refused by the server.
diff -u - "$tmp/replay-calls" <<'EXPECTED'
GET Replay session 4
GET Replay session 5
GET Replay session 6
GET Remote session 2
GET Remote session 2
POST stop-generating
POST generation
GET Remote session 1
EXPECTED
echo 'PASS GTK turn replay after restart, live reconnect, access denial, stop and interrupted POST recovery'
