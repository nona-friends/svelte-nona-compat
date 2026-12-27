# A separate guest owns this two-page history. The fixture records body
# reads in order, including the readback required to open an old match.
search_reads=''
check_search_reads() {
  local actual
  search_reads+=$1
  actual=$(tr -d '\n' <"$tmp/search-reads")
  if [[ $actual != "$search_reads" ]]; then
    echo "Unexpected conversation reads, wanted $search_reads but got $actual" >&2
    return 1
  fi
  test ! -e "$tmp/search-unexpected"
}
search_absent() {
  local view text
  view=$(awk '/^VIEW / { last=$0 } END { print last }' "$events")
  for text in "$@"; do
    if [[ $view == *"$text"* ]]; then
      echo "Unexpected '$text' in search view" >&2
      return 1
    fi
  done
}
search_hits() {
  click 'Search messages'
  expect 'Matching messages · 7'
  expect '1–6 of 7'
  expect 'Amber sample 1'
  expect 'Amber sample 6'
  search_absent 'Amber instructions' 'Amber.txt'
  check_search_reads 012345678
  click 'Next page'
  expect '7–7 of 7'
  expect "Amber orchard $nonce"
}

touch "$tmp/start-search"
launch search --server "$base"
click Connect
expect "Notebook $nonce"
test ! -e "$tmp/start-search"
input 'draft before searching' Message
expect 'draft before searching'
click History
expect 'History loaded'
expect '1–6 of 9'
grep -Fxq 'PASS search index page 1' "$log/fixture.log"
input 'aMbEr' 'Search history'
expect 'Amber reference'
expect '1–1 of 1'
check_search_reads 0

# Cancel while the service is still handling the second GET. Do not
# accept a changed status alone, or matches from an incomplete scan.
touch "$tmp/search-hold"
click 'Search messages'
expect 'Searching messages'
timeout 5 bash -c 'until test -e "$1"; do sleep .05; done' _ "$tmp/search-waiting"
click Cancel
expect 'Message search cancelled'
timeout 5 bash -c 'until test -e "$1"; do sleep .05; done' _ "$tmp/search-cancelled"
check_search_reads 01
search_absent 'Matching messages' 'Amber sample'

touch "$tmp/search-reject"
click 'Search messages'
expect 'Chat UI HTTP 503'
check_search_reads 012
search_absent 'Matching messages' 'Amber sample'
search_hits
capture search-results
touch "$tmp/search-changed"
click 'Open 1'
expect 'Message changed. Search again.'
check_search_reads 7
search_absent "River bend $nonce" "Amber ridge $nonce" 'Message found'
test ! -e "$tmp/search-changed"

search_hits
click 'Open 1'
expect 'Message found'
expect "River bend $nonce"
check_search_reads 7
search_absent 'draft before searching' "Main ridge $nonce"
# Verify the complete path in the native text view. The hit is neither
# the newest branch nor its leaf. Next must act on the matched reply.
expected_path=$'You\nPick a viewpoint.\n\nAssistant\nAmber orchard '"$nonce"$'\n\nYou\nWhere exactly?\n\nAssistant\nRiver bend '"$nonce"
[[ $(read_transcript) == "$expected_path" ]]
capture search-branch
click Next
expect "Main ridge $nonce"
search_absent "River bend $nonce"
click Previous
expect "Amber orchard $nonce"
input 'separate branch draft' Message
click History
expect '7–9 of 9'
click 'Previous page'
expect '1–6 of 9'
click 'Open 1'
expect "Notebook $nonce"
expect 'draft before searching'
check_search_reads 0
search_absent 'separate branch draft'

click History
expect 'History loaded'
input 'missing' 'Search history'
expect 'No matching conversations'
click 'Search messages'
expect 'No matching messages'
check_search_reads 012345678
click 'Show titles'
expect 'No matching conversations'
click 'Back to chat'
expect 'draft before searching'
click History
expect 'History loaded'
input 'Amber sample 2' 'Search history'
click 'Search messages'
expect 'Matching messages · 1'
click 'Open 1'
expect 'Message found'
check_search_reads 0123456782
[[ $(read_transcript) == "$(printf 'Quiet %.0s' {1..8})Amber sample 2" ]]
click 'Earlier text'
expect 'Which pigment?'
[[ $(read_transcript) == $'You\nWhich pigment?\n\nAssistant\n'"$(printf 'Quiet %.0s' {1..2492})" ]]
close_app
echo 'PASS GTK message search, overlapping pages, cancellation, 503, stale hit, hidden branch and original draft'

touch "$tmp/start-search"
open_client "$base" "$log/search-private.log"
wait_for_text "Notebook $nonce"
find_orchard "$log/search-private.png"
wait_for_text "River bend $nonce"
[[ $(<"$log/copied.txt") == "$expected_path" ]]
check_search_reads 00123456787
close_client
echo 'PASS private GTK search by text across branches with trace disabled'
