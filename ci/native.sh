#!/usr/bin/env bash
set -euo pipefail
mkdir -p out/receipts
revision=3a785121c27273241c9b92d2efe42c8dbde96958
test "$(git -C out/nona rev-parse HEAD)" = "$revision"
test "$(node -v)" = v26.9.0
echo "client=$(git rev-parse HEAD) compiler=$revision"
(
  cd out/nona
  test "$(node -p 'require("./package.json").version')" = 0.38.0
  npm ci --ignore-scripts --no-audit --no-fund
  npm run build
  node dist/cli.js --version
)
sha256sum out/client.js
timeout -k 15 600 node out/nona/dist/cli.js build out/client.js --target linux-x64 -o out/native
file out/native | grep -E 'ELF 64-bit.*x86-64'
(cd out && sha256sum native > SHA256SUMS && cat SHA256SUMS)
cp out/SHA256SUMS out/receipts/
cp out/nona/LICENSE out/LICENSE.nona
cp out/nona/THIRD_PARTY_NOTICES.md out/
# Include the pinned client license and dependency notices with the executable.
mkdir -p out/licenses
shopt -s nocaseglob nullglob
cp client/upstream/license* out/licenses/
cp --parents node_modules/*/license* node_modules/@*/*/license* out/licenses/
(cd out && tar -czf client-linux-x64.tar.gz native SHA256SUMS LICENSE.nona THIRD_PARTY_NOTICES.md licenses)
