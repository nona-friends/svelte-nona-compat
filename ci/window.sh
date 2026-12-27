# Exercise the packaged program without trace on the private Xvfb display.
# Positions are measured in the initial 940x740 client area.
source ci/clipboard.sh
press_at() { xdotool mousemove --window "$wid" "$1" "$2" click 1; }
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
