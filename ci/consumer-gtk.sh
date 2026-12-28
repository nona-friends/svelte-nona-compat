#!/usr/bin/env bash
set -euo pipefail
limit=()
if [[ -n ${NONA_MASK:-} ]]; then limit=(taskset "$NONA_MASK"); fi

if [[ ${1:-} != display ]]; then
  export LANG=C.UTF-8 GDK_BACKEND=x11 GSK_RENDERER=cairo GTK_A11Y=none
  exec timeout -k 5 50 "${limit[@]}" dbus-run-session -- "${limit[@]}" xvfb-run -a -s '-screen 0 1024x768x24 -noreset -nolisten tcp' "${limit[@]}" bash ci/consumer-gtk.sh display
fi

mkdir -p out/receipts
log=out/receipts/consumer.txt
file out/consumer-native | grep -E 'ELF 64-bit.*x86-64'
ldd out/consumer-native >out/receipts/consumer-libs.txt
if grep -Ei 'libnode|webkit|electron|not found' out/receipts/consumer-libs.txt; then exit 1; fi
empty=$(mktemp -d)
openbox >out/receipts/consumer-wm.txt 2>&1 &
wm=$!
cleanup() {
  if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; fi
  kill "$wm" 2>/dev/null || true
  rmdir "$empty"
  cat "$log"
}
trap cleanup EXIT
"${limit[@]}" env PATH="$empty" "$PWD/out/consumer-native" >"$log" 2>&1 &
pid=$!
expect() {
  for _ in {1..100}; do
    if grep -Exq "$1" "$log"; then return; fi
    kill -0 "$pid"
    sleep .05
  done
  echo "Missing GTK event: $1" >&2
  exit 1
}
expect READY
if [[ -n ${NONA_MASK:-} ]]; then
  taskset -p "$pid" | grep -i "${NONA_MASK#0x}$"
  python3 -c 'import os,sys; p = os.getpriority(os.PRIO_PROCESS, int(sys.argv[1])); print("nice", p); sys.exit(p < 5)' "$pid"
fi
wid=$(timeout 8 xdotool search --sync --onlyvisible --name '^Clicks$' | head -1)
timeout 8 xdotool windowactivate --sync "$wid"
expect 'VIEW Count 0'
for n in 0 1; do
  expect "CONTROL [0-9]+ [0-9]+ button Count $n"
  read -r _ x y _ < <(grep -E "^CONTROL .* button Count $n$" "$log" | tail -1)
  xdotool mousemove --window "$wid" "$x" "$y" sleep .12 click 1
  expect "VIEW Count $((n+1))"
done
scrot -o out/receipts/consumer.png
xdotool key --clearmodifiers alt+F4
wait "$pid"
pid=
test "$(grep -Fxc CLOSED "$log")" = 1

(cd out && sha256sum -c *-nona-compat-*.tgz.sha256)
python3 - "${GITHUB_SHA:-$(git rev-parse HEAD)}" <<'PY'
import hashlib, json, pathlib, sys
out = pathlib.Path('out')
archive, = out.glob('*-nona-compat-*.tgz')
receipt = dict(archive=archive.name, sha256=hashlib.sha256(archive.read_bytes()).hexdigest(),
               commit=sys.argv[1], gtkSmoke='passed')
(out / 'consumer-receipt.json').write_text(json.dumps(receipt) + '\n')
print('PASS installed GTK counter, two clicks and clean shutdown', receipt)
PY
