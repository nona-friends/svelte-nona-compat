# The server owns this disposable account and its obsolete conversation.
# A new client reconnects to the same account with a fresh session grant.
start_models() {
  touch "$tmp/start-models"
  launch "$1" --server "$base"
  click Connect
  expect "Archive answer $nonce"
  test ! -e "$tmp/start-models"
}
start_models models
expect 'Model unavailable'
input 'unsent model draft' Message
click Models
expect 'Models loaded'
expect '1–4 of 6'
click 'Next page'
expect '5–6 of 6'
expect 'Ocean Writer'
expect 'Hill Coder'
click 'Previous page'
expect '1–4 of 6'
input 'absent' 'Search models'
expect 'No matching models'
input 'STUDIO writer' 'Search models'
expect '1–1 of 1'
click 'Details 1'
expect 'Model details loaded'
expect "Ocean notes $nonce"
expect 'Providers · cpu, gpu'
expect 'max_tokens · 4096'
expect 'Images · On'
capture model-detail
touch "$tmp/refuse-subscribe"
click 'Choose model'
expect 'Chat UI HTTP 503'
test "$(wc -l <"$tmp/model-subscriptions")" = 1
click 'Choose model'
expect 'Model selected · studio/ocean'
expect "Archive answer $nonce"
expect 'Model unavailable'
expect 'unsent model draft'
test ! -e "$tmp/model-replacements"
test ! -e "$tmp/model-creations"
click Models
expect 'Models loaded'
click 'Next page'
expect 'New chats'
capture model-list
click 'Details 1'
expect 'Profile default'
click 'Replace model'
expect 'Replace this conversation’s model?'
expect 'Current model · lab/retired'
expect 'Replacement · studio/ocean'
capture model-confirm
click 'Keep model'
expect 'Replacement cancelled'
test ! -e "$tmp/model-replacements"
touch "$tmp/refuse-replace"
click 'Replace model'
expect 'Replace this conversation’s model?'
click 'Confirm change'
expect 'Chat UI HTTP 503'
test "$(wc -l <"$tmp/model-replacements")" = 1
click 'Replace model'
expect 'Replace this conversation’s model?'
click 'Confirm change'
expect 'Conversation model replaced · studio/ocean'
expect 'Produced by · lab/retired'
expect "Archive answer $nonce"
expect 'unsent model draft'
capture model-replaced
close_app

start_models models-restarted
expect 'Produced by · lab/retired'
click Models
expect 'Models loaded'
click 'Next page'
expect 'Current chat'
expect 'New chats'
click 'Details 2'
expect "Hill notes $nonce"
expect 'Reasoning · On'
click 'Start chat'
expect 'Conversation created'
expect 'Hill conversation'
expect 'team/hill'
close_app
test "$(wc -l <"$tmp/model-subscriptions")" = 2
test "$(wc -l <"$tmp/model-replacements")" = 2
test "$(wc -l <"$tmp/model-creations")" = 1
for receipt in 'unavailable model lab/retired' 'model details studio/ocean' 'refused model subscription' \
    'subscribed model studio/ocean' 'refused model replacement' 'replaced model lab/retired with studio/ocean' \
    'restored model studio/ocean' 'model details team/hill' 'one-off chat team/hill default studio/ocean'; do
  grep -Fxq "PASS $receipt" "$log/fixture.log"
done
echo 'PASS GTK model search, capability details, verified subscription, replacement, restart and one-off conversation'
