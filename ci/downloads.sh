# Sourced by network.sh. Use a real Linux directory, including on WSL where
# the checkout can be on a Windows mount with different file-mode semantics.
destination=$(mktemp -d /tmp/nona-files.XXXXXXXX)

open_downloads() {
  printf '%s' "$1" >"$tmp/issue-download-cookie"
  launch "files-$1" --server "$base"
  click 'Connect'
  expect 'Field notes'
  expect 'Attachment · route.txt'
  test ! -e "$tmp/issue-download-cookie"
  click 'Files'
  expect 'Conversation JSON'
  if [[ $1 == member ]]; then
    select_output "$destination"
    expect "$destination"
  else
    input "$destination" 'Destination folder'
  fi
}

save_download() {
  after=$(wc -l <"$events")
  save_download_as "$1" "$destination"
  expect 'Saved '
  expect "Saved $(stat -c %s "$tmp/expected-$2") bytes"
  cmp "$destination/$1" "$tmp/expected-$2"
}

open_downloads member
printf 'preserve this file' >"$destination/keep.json"
input 'keep.json' 'File name'
click 'Save file'
expect 'That name already exists'
test "$(cat "$destination/keep.json")" = 'preserve this file'
save_download trace.json trace
click 'Next file'
expect 'route.txt'
save_download route.txt attachment
capture attachment
click 'Next file'
expect 'Account ZIP'
input 'denied.zip' 'File name'
click 'Save file'
expect 'Chat UI HTTP 403'
grep -Fq 'PASS non-admin archive denied' "$log/fixture.log"
test ! -e "$destination/denied.zip"
click 'Back to chat'
expect 'Coastal path'
close_app

# A new process gets a different synthetic session, now with export access.
open_downloads admin
click 'Next file'
expect 'route.txt'
click 'Next file'
expect 'Account ZIP'
save_download archive.zip archive
capture archive
close_app
test "$(grep -Fc 'PASS download archive ' "$log/fixture.log")" = 1

# Reopen every file after the restart. Compare against the actual server
# payloads, including the exact ZIP byte stream, before inspecting its members.
python3 -B - "$destination" "$tmp" <<'PY'
import hashlib
import json
import os
import stat
import sys
import zipfile
from pathlib import Path

folder, receipts = map(Path, sys.argv[1:])
files = {'trace.json': 'trace', 'route.txt': 'attachment', 'archive.zip': 'archive'}
assert {p.name for p in folder.iterdir()} == set(files) | {'keep.json'}
assert (folder / 'keep.json').read_bytes() == b'preserve this file'
for name, label in files.items():
    path = folder / name
    info = path.lstat()
    assert stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid()
    assert stat.S_IMODE(info.st_mode) == 0o600, (label, oct(info.st_mode))
    assert path.read_bytes() == (receipts / ('expected-' + label)).read_bytes()
trace = json.loads((folder / 'trace.json').read_bytes())
assert trace['format'] == 'chat-ui-conversation-trace' and trace['version'] == 1
chat = trace['conversation']
assert chat['title'] == 'Field notes'
assert {'Forest path', 'Coastal path'} <= {m['content'] for m in chat['messages']}
route = (folder / 'route.txt').read_bytes()
digest = hashlib.sha256(route).hexdigest()
assert chat['messages'][1]['files'][0]['value'] == digest
with zipfile.ZipFile(folder / 'archive.zip') as archive:
    assert archive.testzip() is None
    assert json.loads(archive.read('assistants.json')) == []
    assert json.loads(archive.read('conversations.json'))[0]['_id'] == chat['id']
    assert archive.read(f"file-{chat['id']}-{digest[:8]}.txt") == route
for name in [*files, 'keep.json']:
    (folder / name).unlink()
folder.rmdir()
print('PASS private trace, saved attachment, no overwrite, archive permission and byte-exact restart')
PY
