#!/usr/bin/env bash
set -euo pipefail
compiler=${1:-out/nona}
mkdir -p out/licenses out/receipts
(cd out && sha256sum native > SHA256SUMS && sha256sum -c SHA256SUMS)
cp out/SHA256SUMS out/receipts/
cp "$compiler/LICENSE" out/LICENSE.nona
cp "$compiler/THIRD_PARTY_NOTICES.md" out/
shopt -s nocaseglob nullglob
cp client/upstream/license* out/licenses/
cp --parents node_modules/*/license* node_modules/@*/*/license* out/licenses/
(cd out && tar --mode='u=rwX,go=rX' -czf client-linux-x64.tar.gz native SHA256SUMS LICENSE.nona THIRD_PARTY_NOTICES.md licenses)
check=$(mktemp -d)
trap 'rm -rf -- "$check"' EXIT
tar -xzf out/client-linux-x64.tar.gz -C "$check"
(cd "$check" && test -x native && sha256sum -c SHA256SUMS)
cmp out/native "$check/native"
(cd out && sha256sum client-linux-x64.tar.gz > client-linux-x64.tar.gz.sha256)
