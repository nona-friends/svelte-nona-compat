# Exercise the packaged program without trace on the private Xvfb display.
# Positions are measured in the initial 940x740 client area.
source ci/clipboard.sh
press_at() { xdotool mousemove --window "$wid" "$1" "$2" click 1; }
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
    read_transcript >"$log/copied.txt"
    if grep -Fq "$1" "$log/copied.txt"; then return 0; fi
    sleep .15
  done
  echo "Expected text was absent from the GTK selection" >&2
  return 1
}
