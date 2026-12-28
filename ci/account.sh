# Private GTK window. All accounts belong to the disposable loopback server.
unset NONA_CHAT_COOKIE NONA_CHAT_TOKEN
touch "$tmp/start-account"
calls="$tmp/account-calls"
account_event() {
  timeout 8 bash -c 'until [[ $(grep -Fxc "$1" "$2" || true) == "$3" ]]; do
    kill -0 "$4" || exit 1
    sleep .1
  done' _ "$1" "$calls" "$2" "$pid"
  sleep .23
}
account_tap() { press_at "$1" "$2"; sleep .22; }
open_member() {
  touch "$tmp/issue-account-cookie"
  open_client "$base" "$log/account-$1.log"
  wait_for_text "Alice diary $nonce"
}
open_member owner
account_tap 582 47
account_event cookie:user 2
capture account-owner
account_tap 831 47 # back to Alice
account_tap 330 640
xdotool type --clearmodifiers --delay 15 -- 'unsent profile draft'
account_tap 582 47
account_event cookie:user 3
enter_token() {
  account_tap 340 527
  xdotool key --clearmodifiers ctrl+a
  xdotool type --clearmodifiers --delay 25 -- "$1"
  sleep .2
}
# A rejected sign-in preserves the original member's draft and history.
enter_token "bad-$nonce"
account_tap 843 527
account_event invalid:credentials 1
account_tap 833 47
wait_for_text "Alice diary $nonce"
account_draft() {
  printf '%s' sentinel | xclip -selection clipboard -in
  account_tap 340 640
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .1
  timeout 2 xclip -selection clipboard -out
}
[[ $(account_draft) == 'unsent profile draft' ]]
account_tap 582 47
account_event cookie:user 4
enter_token "demo-$nonce"
capture account-password
account_tap 843 527
wait_for_text "Token diary $nonce"
account_event token:chat 1
account_tap 582 47
account_event token:user 2
capture account-token
account_tap 265 381
capture account-disconnect
account_tap 98 263  # keep the token session
account_tap 834 47
wait_for_text "Token diary $nonce"
account_tap 582 47
account_event token:user 3
account_tap 265 381
account_tap 265 263 # local disconnect, no POST
if grep -q ':logout-' "$calls"; then exit 1; fi

# Reconnect to the original user in this process. The same chat ID from
# the two accounts must not revive a draft after a successful switch.
touch "$tmp/issue-account-cookie"
account_tap 716 47
account_event cookie:chat 2
wait_for_text "Alice diary $nonce"
account_tap 340 640
xdotool key --clearmodifiers ctrl+End
xdotool type --clearmodifiers --delay 15 -- 'fresh draft'
[[ $(account_draft) == 'fresh draft' ]]
account_tap 582 47
account_event cookie:user 6
account_tap 100 381
capture account-confirm
account_tap 98 263  # cancel server sign-out
if grep -q ':logout-' "$calls"; then exit 1; fi
touch "$tmp/refuse-signout"
account_tap 100 381
account_tap 265 263
account_event cookie:logout-denied 1
test ! -e "$tmp/signed-out"
account_tap 830 47
wait_for_text "Alice diary $nonce"
account_tap 582 47
account_event cookie:user 8
touch "$tmp/uncertain-signout"
account_tap 100 381
account_tap 265 263
account_event cookie:logout-uncertain 1
capture account-uncertain
test ! -e "$tmp/signed-out"
[[ $(grep -c ':logout-' "$calls") == 2 ]]
account_tap 716 47
account_event guest:list 1
account_event guest:user 1
close_client

# The first profile read after opening a chat must notice an expired
# account, even if the Account panel was never opened in that process.
open_member expired
touch "$tmp/expire-account"
account_tap 582 47
account_event cookie:expired 1
account_tap 716 47
account_event guest:list 2
account_event guest:user 2
close_client

# A fresh, independently authenticated session can confirm sign-out.
open_member restart
account_tap 582 47
account_event cookie:user 12
account_tap 100 381
account_tap 265 263
account_event cookie:logout-ok 1
test -e "$tmp/signed-out"
capture account-left
account_tap 716 47
account_event guest:list 3
account_event guest:user 3
account_tap 582 47
account_event guest:user 4
capture account-guest
[[ $(grep -c ':logout-' "$calls") == 3 ]]
[[ $(grep -c '^invalid:credentials' "$calls") == 1 ]]
echo 'PASS GTK rejected token, session switch, draft isolation, cancel, refused and uncertain sign-out, logout and guest'
close_client
unlink "$tmp/start-account"
test ! -e "$tmp/issue-account-cookie"
if grep -Eq 'team=alice|^VIEW |^CONTROL |(bad|demo)-[0-9a-f]+' "$log"/account-*.log "$calls" "$log/fixture.log"; then
  echo 'Unexpected private data in account log'
  exit 1
fi
if grep -Fxq 'invalid:request' "$calls"; then exit 1; fi
