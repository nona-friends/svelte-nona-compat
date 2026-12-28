# Two fresh clients on the loopback fixture. The second receives the exact
# public URL copied from the first GTK text view, without its guest cookie.
start_share_session() {
  touch "$tmp/start-share-$1"
  launch "$2" --server "$base"
  click Connect
  expect "$3"
  test ! -e "$tmp/start-share-$1"
}
copy_shared_text() {
  printf '%s' '__empty_share_selection__' | xclip -selection clipboard -in
  press textview "$1"
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .10
  shared_text=$(timeout 2 xclip -selection clipboard -out)
}

start_share_session owner share-owner "Coast $nonce"
click Previous
expect "Forest $nonce"
click Share
expect 'Share chat'
click 'Share chat'
expect 'Create link'
expect '4 messages across all branches'
expect 'attached files, tool activity and the system prompt'
click 'Keep private'
expect 'Share chat'
test ! -e "$tmp/sharing-calls"
click 'Share chat'
expect 'Create link'
click 'Create link'
expect 'Public link ready'
capture shared-link
copy_shared_text 'Share link'
shared_url=$shared_text
test "$shared_url" = "$base/r/${nonce:0:7}?leafId=$(<"$tmp/share-leaf")"
test "$(<"$tmp/sharing-calls")" = 'publish'
click 'Back to chat'
expect "Forest $nonce"
close_app

start_share_session reader share-reader "Reader memo $nonce"
input 'unsent journal draft' Message
expect 'unsent journal draft'
click Share
expect 'Preview link'
press entry 'Open link'
printf '%s' "$shared_url" | xclip -selection clipboard -in
xdotool key --clearmodifiers ctrl+a ctrl+v
expect "$shared_url"
click 'Preview link'
expect 'Viewing shared conversation'
expect "Forest $nonce"
capture shared-preview
copy_shared_text 'Shared conversation'
[[ "$shared_text" == *'Choose a trail'* && "$shared_text" == *"Forest $nonce"* ]]
[[ "$shared_text" != *"Coast $nonce"* && "$shared_text" != *'unsent journal draft'* ]]
click Next
expect "Coast $nonce"
click Previous
expect "Forest $nonce"
test "$(<"$tmp/sharing-calls")" = 'publish'
click 'Import chat'
expect 'Chat UI HTTP 403'
expect "Forest $nonce"
test "$(wc -l <"$tmp/sharing-calls")" = 2
click 'Import chat'
expect 'Conversation imported'
expect 'Atlas notes'
expect "Forest $nonce"
if grep '^VIEW ' "$events" | tail -1 | grep -Fq 'unsent journal draft'; then exit 1; fi
click 'Older chat'
expect "Reader memo $nonce"
expect 'unsent journal draft'
close_app

# Restart without a remembered branch. The default leaf and its sibling
# must both be in the reader's own history alongside the original journal.
start_share_session reader share-restarted "Coast $nonce"
expect 'Atlas notes'
click Previous
expect "Forest $nonce"
click 'Older chat'
expect "Reader memo $nonce"
close_app

# Publishing a different conversation fails after the public insert. The
# client must not imply that cancellation can still keep it private or retry
# the POST on its own. A second request would return the existing share ID.
start_share_session owner share-uncertain "Coast $nonce"
click 'Older chat'
expect "Beacon $nonce"
click Share
expect 'Share chat'
click 'Share chat'
expect 'Create link'
click 'Create link'
expect 'The server may have created a public link.'
expect 'Returning to the chat does not revoke a link.'
expect 'Back to chat'
awk '/^VIEW / { forbidden = /Keep private|Create link|Public link ready/ }
     END { exit forbidden }' "$events"
click 'Back to chat'
expect "Beacon $nonce"
close_app
diff -u - "$tmp/sharing-calls" <<'EXPECTED'
publish
import denied
import
publish uncertain
EXPECTED
for receipt in 'shared both branches' 'opened public snapshot' 'import denied' \
    'imported both branches' 'restored imported history' 'public snapshot committed before HTTP 500'; do
  grep -Fxq "PASS $receipt" "$log/fixture.log"
done
echo 'PASS GTK share consent, branch link, cross-session preview, refused import, draft and restart'
echo 'PASS GTK uncertain publication after HTTP 500 without retry or privacy claim'
