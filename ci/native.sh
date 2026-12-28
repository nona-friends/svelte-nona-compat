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
timeout -k 15 180 node out/nona/dist/cli.js build out/consumer.js --target linux-x64 -o out/consumer-native
sha256sum out/client.js
timeout -k 15 600 node out/nona/dist/cli.js build out/client.js --module --target linux-x64 -o out/native
bash ci/image.sh
file out/native | grep -E 'ELF 64-bit.*x86-64'
bash ci/archive.sh
cat out/SHA256SUMS
