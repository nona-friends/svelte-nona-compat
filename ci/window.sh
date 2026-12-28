# Exercise the packaged program without trace on the private Xvfb display.
# Positions are measured in the initial 940x740 client area.
source ci/clipboard.sh
press_at() { xdotool mousemove --window "$wid" "$1" "$2" click 1; }
# Both isolated guests have one non-default reply containing "Orchard".
# The title query is empty of results. Only a completed body search can
# expose the Open button. Read the transcript back in the caller.
find_orchard() {
  local query=Orchard
  press_at 590 219
  for _ in {1..16}; do
    sleep .15
    press_at 646 128
    printf '%s' "$query" | xclip -selection clipboard -in
    xdotool key --clearmodifiers ctrl+a ctrl+v
    sleep .12
    printf '%s' sentinel | xclip -selection clipboard -in
    xdotool key --clearmodifiers ctrl+a ctrl+c
    sleep .1
    if [[ $(timeout 2 xclip -selection clipboard -out) == "$query" ]]; then break; fi
  done
  [[ $(timeout 2 xclip -selection clipboard -out) == "$query" ]]
  press_at 384 128
  sleep .85
  scrot -o "$1"
  press_at 860 217
}
select_output() {
  local picker
  press_at 842 301
  picker=$(timeout 7 xdotool search --sync --onlyvisible --name '^Save files in$' | tail -1)
  timeout 5 xdotool windowactivate --sync "$picker"
  sleep .25
  printf '%s' "$1" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+l
  sleep .15
  xdotool key --clearmodifiers ctrl+v
  sleep .25
  xdotool key --clearmodifiers Return
  timeout 7 bash -c 'until [[ $(xdotool getactivewindow) == "$1" ]]; do sleep .08; done' _ "$wid"
  timeout 5 xdotool windowactivate --sync "$wid"
  sleep .25
}
save_download_as() {
  press_at 387 380
  xdotool key --clearmodifiers ctrl+a
  xdotool type --clearmodifiers --delay 25 -- "$1"
  sleep .15
  press_at 842 379
  timeout 10 bash -c 'until test -s "$1"; do kill -0 "$2" || exit 1; sleep .1; done' _ "$2/$1" "$pid"
  sleep .25
}
# Shared by the loopback service check and the upstream deployment. The
# hosted client deliberately runs without trace or semantic test hooks.
edit_profile() {
  press_at 526 169
  sleep .2
  press_at 470 258
  xdotool key --clearmodifiers ctrl+a
  xdotool type --clearmodifiers --delay 30 -- 'Answer in haiku'
  sleep .2
  press_at 676 169
  press_at 98 491
  sleep .2
}
select_attachment() {
  local picker
  press_at 836 129
  picker=$(timeout 7 xdotool search --sync --onlyvisible --name '^Attach a file$' | tail -1)
  timeout 5 xdotool windowactivate --sync "$picker"
  sleep .25
  printf '%s' "$1" | xclip -selection clipboard -in
  xdotool key --clearmodifiers ctrl+l
  sleep .15
  xdotool key --clearmodifiers ctrl+v
  sleep .25
  xdotool key --clearmodifiers Return
  # Wait for the owner to regain focus without walking GTK's disappearing
  # child windows, which can race X_QueryTree and return BadWindow.
  timeout 7 bash -c 'until [[ $(xdotool getactivewindow) == "$1" ]]; do sleep .08; done' _ "$wid"
  timeout 5 xdotool windowactivate --sync "$wid"
  sleep .25
}
open_client() {
  ./out/native --server "$1" >"$2" 2>&1 &
  pid=$!
  wid=$(timeout 15 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  press_at 716 47
}
close_client() {
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
}
wait_for_text() {
  for _ in {1..24}; do
    kill -0 "$pid"
    read_transcript "${2:-330}" >"$log/copied.txt"
    if grep -Fq "$1" "$log/copied.txt"; then return 0; fi
    sleep .15
  done
  echo "GTK selection did not match at y=${2:-330} (line ${BASH_LINENO[0]})" >&2
  return 1
}
