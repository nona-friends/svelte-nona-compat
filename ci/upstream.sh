#!/usr/bin/env bash
# Run on an isolated hosted runner with a new MongoDB service and no user secrets.
set -euo pipefail
dir="$PWD/out/upstream"
mkdir -p "$dir"
revision=d5bc26d235f2f4c887d401201557d997830e82cf
test "$(git -C out/chat-ui rev-parse HEAD)" = "$revision"
echo "Chat UI $revision"
(cd out && sha256sum -c client-linux-x64.tar.gz.sha256 && tar xzf client-linux-x64.tar.gz && sha256sum -c SHA256SUMS)
test -x out/native
test -x out/chat-image
export HOST=127.0.0.1 PORT=5199 PUBLIC_ORIGIN=http://127.0.0.1:5199
export PUBLIC_APP_ASSETS=chatui PUBLIC_APP_NAME=ChatUI LOG_LEVEL=warn
export MONGODB_URL=mongodb://127.0.0.1:8790 MONGODB_DB_NAME=nona_chat_ci MONGODB_DIRECT_CONNECTION=true
export OPENAI_BASE_URL=http://127.0.0.1:8788/v1 OPENAI_API_KEY=local-test-only
# Reserve the actual reply budget so Chat UI leaves room for the text attachment.
export MODELS='[{"id":"HuggingFaceTB/SmolLM2-135M-Instruct","parameters":{"max_tokens":48}}]'
export COOKIE_NAME=hf-chat COOKIE_SECURE=false COOKIE_SAMESITE=lax
export ADMIN_CLI_LOGIN=false OPENID_CLIENT_ID='' ENABLE_CONFIG_MANAGER=false
export LLM_ROUTER_ROUTES_PATH='' LLM_ROUTER_ARCH_BASE_URL='' LLM_SUMMARIZATION=false
# The disposable server is reachable only in this job. Its synthetic header
# must stay in server config when the desktop selects the tool by name.
export MCP_ALLOW_INSECURE_URLS=true
export MCP_SERVERS='[{"name":"Weather","url":"http://127.0.0.1:8791/mcp","headers":{"X-Fixture-Auth":"local-only"}}]'
export TASK_MODEL='HuggingFaceTB/SmolLM2-135M-Instruct'
export TOKENIZERS_PARALLELISM=false HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_XET=1
export LANG=C.UTF-8 GDK_BACKEND=x11 GSK_RENDERER=cairo

model=''
server=''
mcp=''
cleanup() {
  local result=$?
  if (( result )); then
    # Report startup error categories, keeping credentials and URLs private.
    if [[ -s "$dir/server.log" ]]; then
      grep -Eo 'Listening on|[[:alnum:]_]+Error|EADDRINUSE|ECONNREFUSED|ETIMEDOUT|ERR_[A-Z_]+' "$dir/server.log" | tail -15 || true
    fi
    for file in "$dir/model.log" "$dir/first.log" "$dir/second.log" "$dir/mcp.log" "$dir/tools.log"; do
      if [[ -f "$file" ]]; then tail -25 "$file"; fi
    done
  fi
  for process in "$server" "$model" "$mcp"; do
    if [[ -n "$process" ]]; then
      kill "$process" 2>/dev/null || true
      wait "$process" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT
ready() {
  local url=$1 pid=$2 seconds=$3
  for ((i=0; i<seconds; i++)); do
    if ! kill -0 "$pid"; then echo "Service exited before $url was ready" >&2; return 1; fi
    if curl --max-time 2 -fs "$url" | grep -Fq 'HuggingFaceTB/SmolLM2-135M-Instruct'; then return; fi
    sleep 1
  done
  echo "Service did not load the pinned model at $url" >&2
  return 1
}

python3 -B -u ci/inference.py "$dir" >"$dir/model.log" 2>&1 &
model=$!
python3 -B -u ci/mcp_fixture.py "$dir" >"$dir/mcp.log" 2>&1 &
mcp=$!
timeout 10 bash -c 'until grep -Fq "READY MCP" "$1"; do kill -0 "$2" || exit 1; sleep .1; done' _ "$dir/mcp.log" "$mcp"
ready "$OPENAI_BASE_URL/models" "$model" 240
export NODE_ENV=production
(cd out/chat-ui && npm run build)
(cd out/chat-ui && exec node server.js) >"$dir/server.log" 2>&1 &
server=$!
ready "$PUBLIC_ORIGIN/api/v2/models" "$server" 90
# This job has the verified Chat UI checkout instead of client/upstream.
# Stage the real client modules against that checkout for Node 24's TS loader.
(
  stage=$(mktemp -d "$dir/account.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  cp client/*.js "$stage/"
  ln -s "$PWD/out/chat-ui" "$stage/upstream"
  cd "$stage"
  timeout 15 env -i PATH="$PATH" node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { createClient } from './api.js'

const guest = createClient('http://127.0.0.1:5199')
const access = await guest.sessionAccess(AbortSignal.timeout(10000))
assert.deepEqual(access, { user: null, loginRequired: false })
const info = await guest.accountInfo(AbortSignal.timeout(10000))
guest.disconnect()
assert.ok(info.user === null, 'Expected an anonymous session')
assert.equal(info.appName, 'ChatUI')
assert.equal(info.loginUrl, '')
for (const field of ['huggingChat', 'loginEnabled', 'isAdmin', 'readOnly', 'canSignOut', 'traceDatasetPush']) {
  assert.equal(info[field], false, field)
}
assert.equal(info.taskModelId, null) // LLM_SUMMARIZATION is off even with TASK_MODEL set.
assert.equal(info.slackMcpSync, null)
assert.deepEqual(info.mlAssistantModels, [])
console.log('PASS Chat UI guest accountInfo, deployment flags and anonymous permissions')
NODE
) | tee "$dir/account.txt"
timeout -k 5 240 dbus-run-session -- xvfb-run -a -s '-screen 0 1440x1024x24 -nolisten tcp' bash ci/live-gtk.sh
kill -0 "$mcp"
grep -Fq 'PASS upstream MCP tools/call' "$dir/mcp.log"
test ! -e "$dir/weather.duplicate"
grep -Fq 'PASS tool provider round tool_calls' "$dir/model.log"
grep -Fq 'PASS tool provider round stop' "$dir/model.log"
kill -0 "$server"
kill -0 "$model"
