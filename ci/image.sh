#!/usr/bin/env bash
set -euo pipefail
mkdir -p out
cc=${CC:-cc}
if [[ "$cc" == cc ]] && ! command -v cc >/dev/null; then cc=x86_64-linux-gnu-gcc-13; fi
flags=(-l:libgdk_pixbuf-2.0.so.0 -l:libgobject-2.0.so.0 -l:libglib-2.0.so.0)
if command -v pkg-config >/dev/null && pkg-config --exists gdk-pixbuf-2.0; then
  read -ra flags <<<"$(pkg-config --cflags --libs gdk-pixbuf-2.0)"
fi
"$cc" -std=c11 -O2 -Wall -Wextra -Werror -fstack-protector-strong \
  -D_FORTIFY_SOURCE=2 -fPIE -pie -Wl,-z,relro,-z,now,-z,noexecstack \
  client/image.c "${flags[@]}" -o out/chat-image
test -x out/chat-image
