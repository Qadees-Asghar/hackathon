# API examples (cURL)

Copy-paste examples with sample data. Responses come from a local run of `scripts/demo.sh`, some
abridged; ids, keys and timestamps will differ on yours. Full reference: [API_CONTRACT.md](API_CONTRACT.md), or Swagger UI at
`http://localhost:4000/api/docs` while the server runs.

Other ways to run the same scenario:

- `scripts/demo.sh` runs this whole page end to end (bash + curl + node).
- `postman/SyncGuard.postman_collection.json`: import into Postman, then **Run collection**. Every
  request has tests; the keys and ids chain automatically.

Commands are bash (Linux, macOS, Git Bash on Windows). In PowerShell use `curl.exe` and adjust the
quoting, or use Postman.

```bash
API=http://localhost:4000/api
```

## 1. Health

```bash
curl -s $API/health
```

```json
{ "success": true, "data": { "status": "ok", "db": "ok", "time": "2026-12-09T06:19:56.578Z" } }
```

## 2. Register two devices

```bash
curl -s -X POST $API/clients -H 'Content-Type: application/json' -d '{"name":"Laptop A","priority":10}'
curl -s -X POST $API/clients -H 'Content-Type: application/json' -d '{"name":"Phone B","priority":1}'
```

```json
{
  "success": true,
  "data": {
    "clientId": "088c2413-1372-4eea-93dc-8755eb7aadfd",
    "name": "Laptop A",
    "priority": 10,
    "apiKey": "sg_BotrzlnkT...",
    "createdAt": "2026-12-09T06:19:56.633Z"
  }
}
```

The key is shown only once. Keep both:

```bash
KEY_A=sg_...   # from Laptop A
KEY_B=sg_...   # from Phone B
```

## 3. Laptop A creates a task

```bash
curl -s -X POST $API/records -H "Authorization: Bearer $KEY_A" -H 'Content-Type: application/json' \
  -d '{"collection":"tasks","data":{"title":"Buy milk","priority":2}}'
```

`201`, abridged:

```json
{
  "success": true,
  "data": {
    "operationId": "srv-...",
    "outcome": "applied",
    "recordId": "d916a141-afc1-461a-b455-864f8fa23b81",
    "version": 1,
    "record": { "id": "d916a141-...", "collection": "tasks", "data": { "title": "Buy milk", "priority": 2 }, "version": 1, "deleted": false },
    "conflict": null,
    "error": null
  }
}
```

```bash
TASK=d916a141-afc1-461a-b455-864f8fa23b81
```

## 4. Phone B pulls what it has not seen

```bash
curl -s "$API/sync/pull" -H "Authorization: Bearer $KEY_B"
```

```json
{
  "success": true,
  "data": {
    "changes": [{ "id": "d916a141-...", "version": 1, "data": { "title": "Buy milk", "priority": 2 }, "deleted": false }],
    "nextCursor": 1,
    "hasMore": false,
    "serverCursor": 1
  }
}
```

Without `since`, the server uses the cursor it stored for this client, so each pull returns only
what is new. `GET $API/clients/me` shows the stored cursor and `changesBehind`.

## 5. Both edit offline; Laptop A syncs first

```bash
curl -s -X POST $API/sync/push -H "Authorization: Bearer $KEY_A" -H 'Content-Type: application/json' -d '{
  "operations": [
    { "operationId": "laptop-a-0001", "type": "update", "recordId": "'$TASK'", "baseVersion": 1,
      "data": { "title": "Buy bread" } }
  ]
}'
```

Result: `"outcome": "applied", "version": 2`.

## 6. Phone B syncs its stale edit (base version 1)

```bash
curl -s -X POST $API/sync/push -H "Authorization: Bearer $KEY_B" -H 'Content-Type: application/json' -d '{
  "operations": [
    { "operationId": "phone-b-0001", "type": "update", "recordId": "'$TASK'", "baseVersion": 1,
      "data": { "title": "Buy oat milk", "priority": 5 } }
  ]
}'
```

```json
{
  "success": true,
  "data": {
    "results": [
      {
        "operationId": "phone-b-0001",
        "outcome": "conflict_resolved",
        "recordId": "d916a141-...",
        "version": 3,
        "record": { "data": { "title": "Buy oat milk", "priority": 5 }, "version": 3 },
        "conflict": {
          "conflictId": "...",
          "strategy": "FIELD_MERGE_LWW",
          "baseVersion": 1,
          "serverVersion": 2,
          "fieldDecisions": [
            { "field": "title", "base": "Buy milk", "server": "Buy bread", "incoming": "Buy oat milk",
              "result": "Buy oat milk", "winner": "incoming", "reason": "same field changed on both sides; later arrival wins" },
            { "field": "priority", "base": 2, "server": 2, "incoming": 5,
              "result": 5, "winner": "merged", "reason": "changed only by incoming" }
          ]
        },
        "error": null
      }
    ],
    "serverCursor": 3
  }
}
```

`priority` merged cleanly (only B changed it). `title` collided; under the default strategy the
later arrival wins. Sending the same push again returns `"outcome": "duplicate"` and writes nothing.

## 7. Laptop A pulls; both devices hold identical data

```bash
curl -s "$API/sync/pull" -H "Authorization: Bearer $KEY_A"
```

Returns the task at `version: 3`, `{ "title": "Buy oat milk", "priority": 5 }`.

## 8. Nothing is lost: conflict log, history, audit

```bash
curl -s "$API/conflicts?recordId=$TASK" -H "Authorization: Bearer $KEY_A"
curl -s "$API/records/$TASK/history"    -H "Authorization: Bearer $KEY_A"
curl -s "$API/audit?limit=10"           -H "Authorization: Bearer $KEY_A"
```

Conflict record (abridged): base `{"title":"Buy milk","priority":2}`, server
`{"title":"Buy bread","priority":2}`, incoming `{"title":"Buy oat milk","priority":5}`, result
`{"title":"Buy oat milk","priority":5}`.

History: `v1 create Buy milk`, `v2 update Buy bread`, `v3 update Buy oat milk`.

## 9. Other strategies

Priority: add `"strategy": "FIELD_PRIORITY"` to a push. When both devices changed the same field, the
higher-priority device (Laptop A, 10) keeps its value even if Phone B (1) arrives later; fields only
one side changed still merge. Postman folder "2. FIELD_PRIORITY" runs this end to end.

Reject: nothing stale is written. On the single-op endpoint this is a `409`:

```bash
curl -s -X PUT $API/records/$TASK -H "Authorization: Bearer $KEY_B" -H 'Content-Type: application/json' \
  -d '{"baseVersion":1,"data":{"title":"Buy soy milk"},"strategy":"REJECT"}'
```

```json
{ "success": false, "error": { "code": "CONFLICT", "message": "Change rejected: record was modified since baseVersion",
  "details": { "outcome": "rejected", "version": 3, "record": { "data": { "title": "Buy oat milk", "priority": 5 } } } } }
```

## 10. Offline batch and delete

```bash
NOTE=$(node -e "console.log(require('crypto').randomUUID())")   # client-generated id
curl -s -X POST $API/sync/push -H "Authorization: Bearer $KEY_B" -H 'Content-Type: application/json' -d '{
  "operations": [
    { "operationId": "phone-b-0003", "type": "create", "recordId": "'$NOTE'", "collection": "notes", "data": { "body": "written offline" } },
    { "operationId": "phone-b-0004", "type": "update", "recordId": "'$NOTE'", "baseVersion": 1, "data": { "body": "edited offline" } },
    { "operationId": "phone-b-0005", "type": "delete", "recordId": "'$NOTE'", "baseVersion": 2 }
  ]
}'
```

Three `applied` results; the last is a tombstone at version 3, which other devices receive on pull.

Single-op delete: `curl -s -X DELETE "$API/records/$TASK?baseVersion=3" -H "Authorization: Bearer $KEY_A"`.

## 11. Errors

| Request | Response |
|---|---|
| any endpoint without `Authorization` | `401 UNAUTHORIZED` |
| `PUT /records/$TASK` with `baseVersion` higher than the server's | `400 VERSION_AHEAD` |
| `data` with a nested object or array | `400 VALIDATION_FAILED` with field details |
| `GET /records/<unknown uuid>` | `404 NOT_FOUND` |
