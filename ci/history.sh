# Only issue and mutate this test service's separate disposable history.
start_history() {
  touch "$tmp/start-history"
  launch "$1" --server "$base"
  click 'Connect'
  expect "$2"
  test ! -e "$tmp/start-history"
}
start_history history-start "Expedition entry 0 $nonce"
input 'return to original' 'Message'
click History
expect 'History loaded'
expect '1–6 of 9'
expect '2026-02-21 13:30 UTC'
grep -Fq 'PASS history page 1 5 of 9' "$log/fixture.log"
click 'Next page'
expect '7–9 of 9'
click 'Open 1'
expect "Expedition entry 6 $nonce"
input 'delete with second' 'Message'
click History
expect '7–9 of 9'
click 'Previous page'
expect '1–6 of 9'
input 'absent' 'Search history'
expect 'No matching conversations'
input 'eXpEdItIoN' 'Search history'
expect '1–2 of 2'
expect 'Current · Expedition'
capture history-list
click 'Delete 2'
expect 'Delete this conversation?'
expect '2026-02-15 13:30 UTC'
capture history-confirm
click 'Keep chat'
expect 'Deletion cancelled'
test ! -e "$tmp/history-calls"
click 'Delete 2'
expect 'Delete this conversation?'
click 'Delete chat'
expect 'Chat UI HTTP 503'
expect 'Refresh history to continue.'
test "$(wc -l <"$tmp/history-calls")" = 1
click 'Refresh history'
expect 'History refreshed'
expect '1–2 of 2'
click 'Delete 2'
expect 'Delete this conversation?'
click 'Delete chat'
expect 'Conversation deleted'
expect '1–1 of 1'
grep -Fq 'PASS removed second Expedition' "$log/fixture.log"
click 'Open 1'
expect "Expedition entry 0 $nonce"
expect 'return to original'
close_app

start_history history-restarted "Expedition entry 0 $nonce"
click History
expect '1–6 of 8'
click 'Open 2'
expect "Expedition entry 1 $nonce"
click History
expect '1–6 of 8'
click 'Delete 2'
expect 'Delete this conversation?'
click 'Delete chat'
expect 'Chat UI HTTP 500'
grep -Fq 'PASS committed before error' "$log/fixture.log"
click 'Back to chat'
expect 'Deletion unconfirmed'
if grep '^VIEW ' "$events" | tail -1 | grep -Fq "Expedition entry 1 $nonce"; then exit 1; fi
click History
expect '1–6 of 7'
input 'Expedition' 'Search history'
expect '1–1 of 1'
click 'Delete all'
expect 'Delete all conversations?'
expect 'including chats outside the current search'
click 'Keep all'
expect 'Deletion cancelled'
test "$(wc -l <"$tmp/history-calls")" = 3
click 'Delete all'
expect 'Delete all conversations?'
click 'Confirm all'
expect 'Deleted 7 conversations'
expect 'No conversations yet.'
close_app
start_history history-cleared 'No conversations yet.'
click History
expect 'History loaded'
expect 'No conversations yet.'
close_app
grep -Fq 'PASS cleared disposable history 7' "$log/fixture.log"
test "$(wc -l <"$tmp/history-calls")" = 4
echo 'PASS GTK history pages, duplicate titles, cancellation, 503, retained draft and confirmed deletions after restart'
