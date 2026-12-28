#!/usr/bin/env bash
# Called only by the hosted integration under a private Xvfb display.
set -euo pipefail
source ci/window.sh
dir=out/upstream
mkdir "$dir/frames"
tmp=$(mktemp -d)
openbox >"$dir/openbox.log" 2>&1 &
wm=$!
pid=''
cleanup() {
  local result=$?
  if (( result )); then scrot -o "$dir/failure.png" || true; fi
  for process in "$pid" "$wm"; do
    if [[ -n "$process" ]]; then
      kill "$process" 2>/dev/null || true
      wait "$process" 2>/dev/null || true
    fi
  done
  rm -f -- "$tmp/note.txt"
  rmdir -- "$tmp"
}
trap cleanup EXIT
timeout 8 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
# Use a new unprivileged guest in this empty local DB. Only this test's
# clients and independent API readers share its cookie. Never use --trace.
unset NONA_CHAT_TOKEN
export NONA_CHAT_COOKIE="hf-chat=$(cat /proc/sys/kernel/random/uuid)"
export PROMPT='Name three colors and explain them in one sentence.'

base=http://127.0.0.1:5199
select_model() {
  local stage=$1 row=$2 provider=$3 details
  # The directory and its cards load asynchronously. Retry only navigation
  # and inspect the actual read-only GTK text view before a single write.
  for _ in {1..18}; do
    kill -0 "$pid"
    press_at 456 219
    sleep .2
    press_at 834 "$row"
    sleep .2
    printf '%s' '__empty_selection__' | xclip -selection clipboard -in
    press_at 240 420
    xdotool key --clearmodifiers ctrl+a ctrl+c
    sleep .1
    details=$(timeout 2 xclip -selection clipboard -out)
    if grep -Fxq "Providers · $provider" <<<"$details"; then
      if [[ $stage == cpu ]]; then grep -Fxq 'max_tokens · 48' <<<"$details"; fi
      scrot -o "$dir/model-$stage.png"
      press_at 98 257
      python3 -B ci/check_models.py "$stage"
      sleep .3
      return
    fi
  done
  echo "Model details missing from the GTK directory ($stage)" >&2
  return 1
}

copy_final() {
  for _ in {1..40}; do
    kill -0 "$pid"
    read_transcript >"$dir/$1.txt"
    if python3 - "$dir" "$1" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
question, _, reply = (root / (sys.argv[2] + ".txt")).read_text().partition("\n\nAssistant\n")
raise SystemExit("Attachment · note.txt" not in question or reply.strip() != (root / "answer.txt").read_text().strip())
PY
    then
      scrot -o "$dir/$1.png"
      return
    fi
    sleep .2
  done
  echo "Missing generated text in GTK on $1" >&2
  return 1
}

copy_paused() {
  local stage=$1 checkpoint=$2 frame
  timeout 40 bash -c 'until test -s "$1"; do kill -0 "$2" || exit 1; sleep .1; done' \
    _ "$dir/cpu-prefix-$checkpoint.txt" "$pid"
  for n in {1..32}; do
    kill -0 "$pid"
    frame="$dir/frames/$stage-$n.txt"
    read_transcript >"$frame"
    if python3 -B ci/check_replay.py sample "$stage" <"$frame"; then
      test ! -e "$dir/answer.txt"
      cp "$frame" "$dir/$stage.txt"
      scrot -o "$dir/$stage.png"
      return
    fi
    sleep .1
  done
  echo "GTK did not show the paused CPU prefix ($stage)" >&2
  return 1
}

# The first catalog item is also the fresh profile's default. Change it
# twice so a missing subscribe request cannot pass either readback.
python3 -B ci/check_models.py catalog
open_client "$base" "$dir/models.log"
select_model weather 329 fixture
select_model cpu 225 cpu
close_client

open_client "$base" "$dir/first.log"
# The button stays disabled while the model catalog is loading. Verify
# creation in this fresh guest's history before typing anything.
created=false
for _ in {1..8}; do
  kill -0 "$pid"
  sleep .5
  press_at 382 701
  if python3 - <<'PY'
import json, os, time
from urllib.request import Request, urlopen
request = Request("http://127.0.0.1:5199/api/v2/conversations?p=0",
                  headers={"Cookie": os.environ["NONA_CHAT_COOKIE"]})
for _ in range(6):
    time.sleep(.25)
    with urlopen(request, timeout=3) as reply:
        if json.load(reply)["json"]["conversations"]:
            raise SystemExit(0)
raise SystemExit(1)
PY
  then
    created=true
    break
  fi
done
[[ $created == true ]]
sleep .3
printf '%s\n%s' 'Colors: red, green and blue.' 'Café · 🐝' >"$tmp/note.txt"
select_attachment "$tmp/note.txt"
press_at 470 640
xdotool type --clearmodifiers --delay 25 -- "$PROMPT"
press_at 98 701
copy_paused initial 1
# Closing the window detaches the POST but must not stop the producer.
close_client
mv -- "$tmp/note.txt" "$dir/note.txt"
python3 -B ci/check_replay.py 1
open_client "$base" "$dir/resumed.log"
copy_paused reattached 1
touch "$dir/continue-1"
copy_paused advanced 2
python3 -B ci/check_replay.py 2
touch "$dir/continue-2"
for n in {1..135}; do
  kill -0 "$pid"
  read_transcript >"$dir/frames/$n.txt"
  if [[ -s $dir/answer.txt ]]; then break; fi
  sleep .12
done
test -s "$dir/answer.txt"
copy_final generated
# Allow the server to commit the last event and the client to re-fetch.
sleep 1
close_client
# The restarted client must recover the attachment from the server alone.
open_client "$base" "$dir/second.log"
copy_final restarted
press_at 724 219
sleep .3
mkdir -m 700 "$dir/downloads"
select_output "$PWD/$dir/downloads"
save_download_as trace.json "$dir/downloads"
press_at 858 197
sleep .2
save_download_as note.txt "$dir/downloads"
scrot -o "$dir/downloads.png"
press_at 98 425
log=$dir
wait_for_text 'Colors: red, green and blue.'
cmp "$dir/copied.txt" "$dir/note.txt"
scrot -o "$dir/attachment-preview.png"
echo 'PASS full Chat UI attachment preview from GridFS after GTK restart'
close_client
# Read only the generation and event fields needed to verify this turn.
# Use the pinned server's own MongoDB driver in its checkout.
(cd out/chat-ui && node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
import { MongoClient, ObjectId } from 'mongodb'
const { chat } = JSON.parse(readFileSync('../upstream/cpu-turn-1.txt', 'utf8'))
const query = { conversationId: new ObjectId(chat) }
const client = new MongoClient(process.env.MONGODB_URL, { directConnection: true, serverSelectionTimeoutMS: 5000 })
try {
  const db = client.db(process.env.MONGODB_DB_NAME)
  const fields = { _id: 0, generationId: 1, messageId: 1, seq: 1 }
  const runs = await db.collection('generations').find(query, { projection: { ...fields, status: 1 } }).toArray()
  const events = await db.collection('generationEvents')
    .find(query, { projection: { ...fields, event: 1 } }).sort({ seq: 1 }).toArray()
  console.log(JSON.stringify({ runs, events }))
} finally {
  await client.close()
}
NODE
) >"$dir/cpu-journal.txt"
python3 -B ci/compare.py

# A second provider implements the tool-call protocol only. The CPU test
# above must pass independently before this conversation can be created.
log=$dir
open_client "$base" "$dir/tools.log"
wait_for_text 'Attachment · note.txt'
press_at 248 701
press_at 382 701
python3 -B ci/check_tools.py created
sleep .5
press_at 82 289
sleep 1
press_at 724 289
press_at 470 640
xdotool type --clearmodifiers --delay 18 -- 'Use the weather tool for Paris.'
press_at 98 701
python3 -B ci/check_tools.py saved
weather=$(cat "$dir/weather.txt")
receipt="Weather confirmed ${weather##* }"
wait_for_text "$receipt"
wait_for_text 'Tool · weather · completed'
close_client
open_client "$base" "$dir/tools-restart.log"
wait_for_text "$receipt"
if grep -Fq "$weather" "$log/copied.txt"; then exit 1; fi
press_at 858 289
wait_for_text "Result · $weather"
scrot -o "$dir/tools-restart.png"
press_at 858 701
sleep 1
edit_profile
scrot -o "$dir/settings.png"
press_at 834 47
python3 -B ci/check_settings.py saved
wait_for_text "Result · $weather"
close_client
echo 'PASS native selection, configured MCP server, tool result in history and restart'
open_client "$base" "$dir/settings-restart.log"
wait_for_text "$receipt"
press_at 382 701
python3 -B ci/check_settings.py created
python3 -B ci/check_history.py before
sleep .5
press_at 590 219
sleep .75
scrot -o "$dir/history-list.png"
press_at 858 217
sleep .25
press_at 98 289
sleep .25
python3 -B ci/check_history.py kept
press_at 858 217
sleep .25
press_at 264 289
python3 -B ci/check_history.py one
sleep .35
press_at 668 47
sleep .25
scrot -o "$dir/history-all.png"
press_at 264 289
python3 -B ci/check_history.py empty
close_client
open_client "$base" "$dir/empty.log"
sleep .8
press_at 590 219
sleep .5
scrot -o "$dir/history-empty.png"
python3 -B ci/check_history.py empty
close_client
echo 'PASS server preferences and new conversation after native restart'
echo 'PASS confirmed single and bulk removal in the disposable Chat UI guest session'

# Exercise public snapshots only in this deployment's isolated loopback DB.
# Use a new guest, no files, no model calls and no previously generated chat.
[[ $base == http://127.0.0.1:5199 && $PUBLIC_ORIGIN == "$base" && $HOST == 127.0.0.1 && $PORT == 5199 ]]
[[ $MONGODB_URL == mongodb://127.0.0.1:8790 && $MONGODB_DB_NAME == nona_chat_ci ]]
[[ $OPENAI_BASE_URL == http://127.0.0.1:8788/v1 ]]
export NO_PROXY=127.0.0.1 no_proxy=127.0.0.1
share_source='' share_link=''
share_check() (
  cd out/chat-ui
  node --input-type=module - "$1" "$share_source" "$share_link" <<'NODE'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { MongoClient, ObjectId } from 'mongodb'

const [, , stage, sourceId, link] = process.argv
const origin = 'http://127.0.0.1:5199'
const model = 'HuggingFaceTB/SmolLM2-135M-Instruct'
const client = new MongoClient(process.env.MONGODB_URL, { directConnection: true, serverSelectionTimeoutMS: 5000 })
const db = client.db(process.env.MONGODB_DB_NAME)
const chats = db.collection('conversations')
const shares = db.collection('sharedConversations')
async function api(path, body) {
  const response = await fetch(origin + path, {
    headers: { Cookie: process.env.NONA_CHAT_COOKIE, Origin: origin, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(5000),
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  })
  assert.ok(response.ok, stage + ' HTTP ' + response.status)
  const data = await response.json()
  return body ? data : data.json
}
async function history() {
  const page = await api('/api/v2/conversations?p=0')
  assert.equal(page.hasMore, false)
  return page.conversations.map(row => row._id)
}
async function check() {
  if (stage === 'seed') {
    assert.deepEqual(await history(), [])
    // Chat UI creates the session-owned root. Populate only that exact
    // empty document with two completed sibling replies, never a share.
    const { conversationId } = await api('/conversation', { model, preprompt: 'Use a short place name.' })
    assert.match(conversationId, /^[0-9a-f]{24}$/)
    assert.deepEqual(await history(), [conversationId])
    const key = { _id: new ObjectId(conversationId), model, messages: { $size: 1 },
      sessionId: { $exists: true }, userId: { $exists: false } }
    const chat = await chats.findOne(key)
    const [root] = chat.messages
    assert.equal(root.from, 'system')
    assert.equal(root.id, chat.rootMessageId)
    const when = new Date()
    const question = { id: randomUUID(), from: 'user', content: 'Pick a viewpoint.',
      children: [randomUUID(), randomUUID()], ancestors: [root.id], createdAt: when, updatedAt: when }
    const replies = question.children.map((id, index) => ({
      id, from: 'assistant', content: (index ? 'Clifftop ' : 'Orchard ') + conversationId,
      ancestors: [root.id, question.id], children: [], createdAt: when, updatedAt: when,
      updates: [{ type: 'turnState', state: 'done', serverNow: when.getTime() }]
    }))
    const messages = [{ ...root, children: [question.id] }, question, ...replies]
    const result = await chats.updateOne({ ...key, rootMessageId: root.id },
      { $set: { messages, title: 'Two viewpoints', updatedAt: when } })
    assert.equal(result.modifiedCount, 1)
    console.log(conversationId)
    return
  }
  const source = await chats.findOne({ _id: new ObjectId(sourceId) })
  const snapshots = await shares.find({ rootMessageId: source.rootMessageId }).toArray()
  if (stage === 'private') {
    assert.equal(snapshots.length, 0)
    return
  }
  assert.equal(snapshots.length, 1)
  const [snapshot] = snapshots
  assert.match(snapshot._id, /^[A-Za-z0-9_-]{7}$/)
  assert.equal(link, origin + '/r/' + snapshot._id + '?leafId=' + source.messages[2].id)
  assert.ok(!('sessionId' in snapshot) && !('userId' in snapshot))
  const fields = ['title', 'model', 'preprompt', 'rootMessageId', 'messages']
  for (const field of fields) assert.deepEqual(snapshot[field], source[field])
  const publicChat = await api('/api/v2/conversations/' + snapshot._id)
  assert.equal(publicChat.shared, true)
  assert.equal(publicChat.id, snapshot._id)
  assert.deepEqual(publicChat.messages.map(m => m.content), source.messages.map(m => m.content))
  const imported = { 'meta.fromShareId': snapshot._id }
  if (stage === 'preview') {
    assert.deepEqual(await history(), [])
    assert.equal(await chats.countDocuments(imported), 0)
    return
  }
  assert.equal(stage, 'import')
  let ids = await history()
  for (let i = 0; !ids.length && i < 40; i++) { await pause(150); ids = await history() }
  assert.equal(ids.length, 1)
  assert.notEqual(ids[0], sourceId)
  assert.match(ids[0], /^[0-9a-f]{24}$/)
  const copy = await chats.findOne({ _id: new ObjectId(ids[0]), ...imported })
  assert.ok(copy?.sessionId && source.sessionId && copy.sessionId !== source.sessionId)
  assert.equal(await chats.countDocuments(imported), 1)
  for (const field of fields) assert.deepEqual(copy[field], source[field])
  const owned = await api('/api/v2/conversations/' + ids[0])
  assert.equal(owned.shared, false)
  assert.deepEqual(owned.messages, publicChat.messages)
}
try { await check() } finally { await client.close() }
NODE
)

expect_viewpoint() {
  wait_for_text "$1 $share_source"
  [[ $(<"$log/copied.txt") == $'You\nPick a viewpoint.\n\nAssistant\n'"$1 $share_source" ]]
}
paste_share_field() {
  # Retry only local actions while Connect or the post-import GET is
  # pending. Confirm the exact editor text via a fresh selection.
  local x=$1 y=$2 value=$3
  for _ in {1..12}; do
    kill -0 "$pid"
    if [[ $y == 284 ]]; then press_at 858 219; sleep .2; fi
    press_at "$x" "$y"
    printf '%s' "$value" | xclip -selection clipboard -in
    xdotool key --clearmodifiers ctrl+a ctrl+v
    sleep .15
    printf '%s' '__empty_selection__' | xclip -selection clipboard -in
    xdotool key --clearmodifiers ctrl+a ctrl+c
    sleep .1
    if [[ $(timeout 2 xclip -selection clipboard -out) == "$value" ]]; then return 0; fi
  done
  echo "GTK editor at $x $y did not accept its value" >&2
  return 1
}
export NONA_CHAT_COOKIE="hf-chat=$(cat /proc/sys/kernel/random/uuid)"
share_source=$(share_check seed)
[[ $share_source =~ ^[0-9a-f]{24}$ ]]
open_client "$base" "$dir/share-owner.log"
expect_viewpoint Clifftop
find_orchard "$dir/search.png"
expect_viewpoint Orchard
press_at 842 579
expect_viewpoint Clifftop
echo 'PASS Chat UI message search on a hidden MongoDB branch and return to the latest reply'
press_at 98 579
expect_viewpoint Orchard
press_at 858 219
sleep .2
press_at 98 169
sleep .2
scrot -o "$dir/share-confirm.png"
share_check private
press_at 264 389
wait_for_text "$base/r/"
share_link=$(<"$log/copied.txt")
[[ $share_link =~ ^http://127\.0\.0\.1:5199/r/[A-Za-z0-9_-]{7}\?leafId=[0-9a-f-]{36}$ ]]
scrot -o "$dir/share-link.png"
press_at 834 47
expect_viewpoint Orchard
close_client

# Paste only the link from the owner's read-only GTK text view. The new
# desktop process and independent API readers have a different cookie.
export NONA_CHAT_COOKIE="hf-chat=$(cat /proc/sys/kernel/random/uuid)"
open_client "$base" "$dir/share-reader.log"
sleep .5
paste_share_field 387 284 "$share_link"
press_at 842 283
expect_viewpoint Orchard
scrot -o "$dir/share-preview.png"
press_at 842 657
expect_viewpoint Clifftop
press_at 98 657
expect_viewpoint Orchard
share_check preview
press_at 98 701
share_check import
# Only an owned chat has an editable composer. Confirm the initial leaf
# in that workspace before clicking either of its branch controls.
paste_share_field 470 640 'Unsent reader draft'
expect_viewpoint Orchard
press_at 842 579
expect_viewpoint Clifftop
press_at 98 579
expect_viewpoint Orchard
scrot -o "$dir/share-imported.png"
close_client
echo 'PASS native sharing, guest branch preview and independently owned MongoDB import'

# Seed one pending tool form in an independent guest's empty conversation.
# Exercise Chat UI's own elicitation handler and inspect the record before
# and after confirmation. No producer owns this fixture or resumes from it.
export NONA_CHAT_COOKIE="hf-chat=$(cat /proc/sys/kernel/random/uuid)"
qid=$(node ci/check_questions.mjs seed)
[[ $qid =~ ^[0-9a-f]{24}$ ]]
open_client "$base" "$dir/question.log"
# The pending request adds a taller row above the conversation. Target the
# center of each text view so the click stays inside after a layout change.
wait_for_text "Weather station $qid" 421
press_at 842 101
wait_for_text "Choose a city $qid" 295
paste_share_field 470 596 "Paris $qid"
press_at 98 701
wait_for_text "Action · accept" 392
grep -Fq "\"city\": \"Paris $qid\"" "$log/copied.txt"
scrot -o "$dir/question-review.png"
node ci/check_questions.mjs prepared "$qid"
press_at 98 701
node ci/check_questions.mjs resolved "$qid"
wait_for_text "Station refreshed $qid" 413
close_client
echo 'PASS native question confirmation and exact Chat UI database resolution'
