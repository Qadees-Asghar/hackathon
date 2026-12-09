#!/usr/bin/env bash
# SyncGuard demo: two devices edit the same task offline and converge.
# Needs: bash, curl, node (for reading JSON). Backend running (see README).
# Usage: scripts/demo.sh [baseUrl]     default http://localhost:4000/api
set -euo pipefail

API="${1:-${API:-http://localhost:4000/api}}"

# json <expr>: read stdin JSON and print a JS expression of it (j = parsed body).
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const v=($1);console.log(typeof v==='string'?v:JSON.stringify(v))})"; }
step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
call() { # call METHOD PATH [KEY] [BODY]
  local method=$1 path=$2 key=${3:-} body=${4:-}
  local args=(-s -X "$method" "$API$path")
  [[ -n $key ]] && args+=(-H "Authorization: Bearer $key")
  [[ -n $body ]] && args+=(-H 'Content-Type: application/json' -d "$body")
  printf '$ curl -X %s %s%s\n' "$method" "$path" "${body:+ -d '$body'}" >&2
  curl "${args[@]}"
}
op() { echo "demo-$(date +%s%N)-$RANDOM"; }

step "1. Register two devices"
KEY_A=$(call POST /clients "" '{"name":"Laptop A","priority":10}' | json 'j.data.apiKey')
KEY_B=$(call POST /clients "" '{"name":"Phone B","priority":1}' | json 'j.data.apiKey')
echo "Laptop A key: ${KEY_A:0:12}...   Phone B key: ${KEY_B:0:12}..."

step "2. Laptop A creates a task"
TASK=$(call POST /records "$KEY_A" '{"collection":"tasks","data":{"title":"Buy milk","priority":2}}' | json 'j.data.recordId')
echo "task $TASK at version 1"

step "3. Phone B pulls everything it has not seen"
call GET /sync/pull "$KEY_B" | json 'j.data.changes.map(c => ({id: c.id, version: c.version, data: c.data}))'

step "4. Both go offline and edit. Laptop A syncs first"
call POST /sync/push "$KEY_A" "{\"operations\":[{\"operationId\":\"$(op)\",\"type\":\"update\",\"recordId\":\"$TASK\",\"baseVersion\":1,\"data\":{\"title\":\"Buy bread\"}}]}" \
  | json '({outcome: j.data.results[0].outcome, version: j.data.results[0].version})'

step "5. Phone B syncs its stale edit (base version 1)"
call POST /sync/push "$KEY_B" "{\"operations\":[{\"operationId\":\"$(op)\",\"type\":\"update\",\"recordId\":\"$TASK\",\"baseVersion\":1,\"data\":{\"title\":\"Buy oat milk\",\"priority\":5}}]}" \
  | json '(r => ({outcome: r.outcome, version: r.version, data: r.record.data, decisions: r.conflict.fieldDecisions.map(d => `${d.field}: base=${d.base} server=${d.server} incoming=${d.incoming} -> ${d.result} (${d.winner})`)}))(j.data.results[0])'

step "6. Laptop A pulls: both devices now hold the same data"
call GET /sync/pull "$KEY_A" | json "j.data.changes.filter(c => c.id === '$TASK').map(c => ({version: c.version, data: c.data}))"

step "7. Nothing was lost: conflict log and version history"
call GET "/conflicts?recordId=$TASK" "$KEY_A" | json '(c => ({strategy: c.strategy, base: c.baseData, server: c.serverData, incoming: c.incomingData, result: c.resultData}))(j.data.items[0])'
call GET "/records/$TASK/history" "$KEY_A" | json 'j.data.versions.map(v => `v${v.version} ${v.opType}: ${JSON.stringify(v.data)}`)'

step "8. Same situation with REJECT: the stale change is refused"
call PUT "/records/$TASK" "$KEY_B" '{"baseVersion":1,"data":{"title":"Buy soy milk"},"strategy":"REJECT"}' \
  | json '({code: j.error.code, outcome: j.error.details.outcome, serverKeeps: j.error.details.record.data.title})'

step "9. Phone B sync state"
call GET /clients/me "$KEY_B" | json '({lastPullCursor: j.data.lastPullCursor, serverCursor: j.data.serverCursor, changesBehind: j.data.changesBehind})'

printf '\nDone. Swagger UI: %s/docs\n' "$API"
