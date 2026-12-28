# The first session only sees the synthetic Chat UI service. The private
# restart below has no trace. No external image URL or provider is involved.
unset NONA_CHAT_COOKIE NONA_CHAT_TOKEN
# VIEW can arrive before the X11 compositor has painted the new scene.
snapshot() {
  for _ in {1..24}; do
    kill -0 "$pid"
    capture "preview-$1"
    if python3 -B ci/preview_pixels.py "$log" "$1" >/dev/null 2>&1; then return 0; fi
    sleep .2
  done
  python3 -B ci/preview_pixels.py "$log" "$1"
}
touch "$tmp/start-preview"
launch preview --server "$base"
click Connect
expect "Preview notes $nonce"
click Files
expect 'Conversation JSON'
click 'Next file'
expect 'notes.txt'
touch "$tmp/corrupt-preview"
click 'Preview file'
expect 'Attachment does not match its saved hash.'
touch "$tmp/delay-preview"
click 'Preview file'
expect 'Cancel preview'
timeout 6 bash -c 'until grep -Fxq delayed "$1"; do sleep .1; done' _ "$tmp/preview-calls"
click 'Cancel preview'
expect 'Preview cancelled'
timeout 6 bash -c 'until grep -Fxq cancelled "$1"; do sleep .1; done' _ "$tmp/preview-calls"
click 'Preview file'
expect "Page one $nonce"
click 'Next page'
expect "Page two $nonce"
expect 'Казань · Café 🐝'
capture preview-text
click 'Previous page'
expect "Page one $nonce"
after=$(wc -l <"$events")
xdotool key --clearmodifiers Escape
expect 'Files and exports'
click 'Next file'
expect 'landscape.png'
click 'Preview file'
expect 'Image preview'
expect '640 × 400'
snapshot png
click 'Zoom in'
expect '2×'
snapshot zoom
click Right
expect 'Column 3, row 2'
click Up
expect 'Column 3, row 1'
snapshot pan
click 'Fit image'
expect '1×'
click 'Close preview'
expect 'landscape.png'
click 'Next file'
expect 'portrait.jpg'
click 'Preview file'
expect 'Image preview'
expect '400 × 640'
snapshot jpeg
click 'Close preview'
expect 'Files and exports'
click 'Back to chat'
expect 'Picture book'
after=$(wc -l <"$events")
select_attachment "$tmp/local.txt"
expect 'To send (1) · local.txt'
after=$(wc -l <"$events")
select_attachment "$tmp/local.jpg"
expect 'To send (2)'
# The user chose a snapshot of each file. Changing the originals must
# affect neither image nor text. Opening previews must not upload them.
printf 'changed' >"$tmp/local.txt"
printf 'changed' >"$tmp/local.jpg"
click Files
expect 'Local snapshot'
click 'Preview file'
expect "Local snapshot $nonce"
click 'Close preview'
expect 'Files and exports'
click 'Next file'
expect 'local.jpg'
click 'Preview file'
expect 'Image preview'
snapshot local
click 'Close preview'
expect 'local.jpg'
click 'Remove draft file'
expect 'Removed from draft'
click 'Back to chat'
expect 'To send (1) · local.txt'
close_app
diff -u <(printf '%s\n' corrupt delayed cancelled text png jpeg) "$tmp/preview-calls"
echo 'PASS selected branch, rejection, cancellation, paged text, zoom and local snapshots'

# Re-open without trace. Verify actual clipboard data and pixels after the
# restart rather than relying on control labels or the server log alone.
touch "$tmp/start-preview"
open_client "$base" "$log/preview-private.log"
wait_for_text "Preview notes $nonce"
press_at 724 219
sleep .25
press_at 858 197
sleep .2
press_at 98 425
wait_for_text "Page one $nonce"
xdotool key --clearmodifiers Escape
sleep .3
press_at 858 197
sleep .2
press_at 98 425
timeout 6 bash -c 'until [[ $(grep -Fxc png "$1") == 2 ]]; do sleep .1; done' _ "$tmp/preview-calls"
snapshot restarted
python3 -B ci/preview_pixels.py "$log"
close_client
diff -u <(printf '%s\n' corrupt delayed cancelled text png jpeg text png) "$tmp/preview-calls"
if grep -Eq '^VIEW |^CONTROL |/proc/self/fd/|/dev/shm/' "$log/preview-private.log"; then exit 1; fi
