#!/usr/bin/env bash
set -euo pipefail
log=out/receipts
mkdir -p "$log"
if [[ ${1:-} != display ]]; then
  (cd out && sha256sum -c SHA256SUMS)
  ldd out/native out/chat-image | tee "$log/libraries.txt"
  if grep -Fq 'not found' "$log/libraries.txt"; then exit 1; fi
  export LANG=C.UTF-8 GDK_BACKEND=x11 GSK_RENDERER=cairo
  exec timeout -k 5 360 dbus-run-session -- xvfb-run -a -s '-screen 0 1440x1024x24 -nolisten tcp' bash ci/desktop.sh display
fi

tmp=$(mktemp -d "$PWD/out/session.XXXXXXXX")
pid=''
fixture=''
events=''
timeout 8 bash -c 'until xdotool getdisplaygeometry >/dev/null 2>&1; do sleep .05; done'
openbox >"$log/openbox.log" 2>&1 &
wm=$!
cleanup() {
  local result=$?
  if (( result != 0 )); then
    scrot -o "$log/failure.png" || true
    if [[ -n "$events" ]]; then tail -40 "$events" || true; fi
    if [[ -n "$fixture" ]]; then tail -30 "$log/fixture.log" || true; fi
  fi
  for process in "$pid" "$fixture" "$wm"; do
    if [[ -n "$process" ]]; then
      kill "$process" 2>/dev/null || true
      wait "$process" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT
timeout 8 bash -c 'until xdotool get_desktop >/dev/null 2>&1; do sleep .05; done'

# Only the newest render following the last interaction can satisfy a check.
expect() {
  local view previous=''
  for _ in {1..65}; do
    kill -0 "$pid"
    view=$(awk -v n="$after" 'NR > n && /^VIEW / { latest=$0 } END { print latest }' "$events")
    if [[ "$view" == "VIEW "*"$1"* && "$view" == "$previous" ]]; then return 0; fi
    previous=$view
    sleep .10
  done
  echo "Missing '$1' in latest view: $view" >&2
  return 1
}
launch() {
  events="$log/$1.log"
  shift
  [[ -z "$pid" ]]
  ./out/native --trace "$@" >"$events" 2>&1 &
  pid=$!
  timeout 15 bash -c 'until grep -Fxq READY "$1"; do kill -0 "$2" || exit 1; sleep .05; done' _ "$events" "$pid"
  wid=$(timeout 10 xdotool search --sync --onlyvisible --pid "$pid" | tail -1)
  timeout 10 xdotool windowactivate --sync "$wid"
  after=0
  expect ''
}
capture() { scrot -o "$log/$1.png"; }
close_app() {
  xdotool key --clearmodifiers alt+F4
  wait "$pid"
  pid=''
  test "$(grep -Fxc CLOSED "$events")" = 1
}
press() {
  local x y
  if ! read -r x y < <(awk -v role="$1" -v label="$2" '
    /^VIEW / { count=0 }
    $1=="CONTROL" && $4==role {
      if (label=="" || substr($0,index($0," " role " ")+length(role)+2)==label) {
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
  sleep .12
}
click() { press button "$1"; }
input() {
  press entry "${2:-}"
  after=$(wc -l <"$events")
  xdotool key --clearmodifiers ctrl+a BackSpace
  if [[ -n "$1" ]]; then xdotool type --clearmodifiers --delay 30 -- "$1"; fi
  sleep .18
}

if [[ ${SCENARIO:-all} == all || ${SCENARIO:-all} == demo ]]; then
  launch demo --demo
  capture initial
  source ci/scenario.sh
  capture final
  close_app
  echo 'PASS GTK demo and clean exit'
fi
if [[ ${SCENARIO:-all} != demo ]]; then
  python3 -B -u ci/fixture.py "$tmp" >"$log/fixture.log" 2>&1 &
  fixture=$!
  timeout 15 bash -c 'until test -s "$1"; do kill -0 "$2" || exit 1; sleep .05; done' _ "$tmp/url" "$fixture"
  source ci/network.sh
  [[ -z "$pid" ]]
  kill -0 "$fixture"
  echo 'PASS GTK network and clean exit'
fi
