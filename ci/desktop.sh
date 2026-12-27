#!/usr/bin/env bash
set -euo pipefail
log=out/receipts
if [[ ${1:-} != display ]]; then
  mkdir -p "$log"
  (cd out && sha256sum -c SHA256SUMS)
  ldd out/native | tee "$log/libraries.txt"
  export LANG=C.UTF-8 GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout -k 5 90 dbus-run-session -- xvfb-run -a -s '-screen 0 1440x1024x24 -nolisten tcp' bash ci/desktop.sh display
fi

events=$log/events.log
openbox >"$log/openbox.log" 2>&1 &
wm=$!
timeout 8 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'
./out/native --trace >"$events" 2>&1 &
pid=$!
cleanup() {
  if (( $? != 0 )); then
    scrot -o "$log/failure.png" || true
    kill "$pid" 2>/dev/null || true
    tail -80 "$events"
  fi
  kill "$wm" 2>/dev/null || true
}
trap cleanup EXIT
timeout 15 bash -c 'until grep -Fxq READY "$1"; do kill -0 "$2" || exit 1; sleep .05; done' _ "$events" "$pid"
wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
timeout 10 xdotool windowactivate --sync "$wid"

# Ignore earlier renders, including matches that disappeared before this action.
after=0
expect() {
  local view previous=''
  for _ in {1..150}; do
    kill -0 "$pid"
    view=$(awk -v n="$after" 'NR > n && /^VIEW / { latest=$0 } END { print latest }' "$events")
    if [[ "$view" == "VIEW "*"$1"* && "$view" == "$previous" ]]; then return 0; fi
    previous=$view
    sleep .15
  done
  echo "Missing '$1' in latest view: $view" >&2
  return 1
}

# Use only the control bounds reported for the most recent view.
press() {
  local x y
  if ! read -r x y < <(awk -v role="$1" -v label="$2" '
    /^VIEW / { count=0 }
    $1=="CONTROL" && $4==role {
      if (role=="entry" || substr($0,index($0," button ")+8)==label) {
        count++; x=$2; y=$3
      }
    }
    END { if (count==1) printf "%.0f %.0f\n", x, y }
  ' "$events"); then
    echo "Expected one $1 '$2'" >&2
    return 1
  fi
  after=$(wc -l <"$events")
  xdotool mousemove --window "$wid" "$x" "$y" click 1
  sleep .15
}
click() { press button "$1"; }
input() {
  press entry ''
  after=$(wc -l <"$events")
  xdotool key --clearmodifiers ctrl+a BackSpace
  if [[ -n "$1" ]]; then xdotool type --clearmodifiers --delay 30 -- "$1"; fi
  sleep .2
}

expect ''
scrot -o "$log/initial.png"
source ci/scenario.sh
scrot -o "$log/final.png"
xdotool key alt+F4
wait "$pid"
test "$(grep -Fxc CLOSED "$events")" = 1
echo 'PASS GTK interactions and clean exit'
