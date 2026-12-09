# Conflict resolution

How SyncGuard detects and resolves concurrent edits. Code: `backend/src/modules/conflict/resolve.ts`
(a pure function, unit-tested in `backend/tests/unit/resolve.test.ts`).

## Detection

Every update and delete carries `baseVersion`: the record version the client last saw. Inside one
locked transaction the server compares it with the current version:

| Comparison | Meaning | Result |
|---|---|---|
| `baseVersion == version` | nobody changed it since | applied, version + 1 |
| `baseVersion < version` | someone else changed it first | **conflict**: strategy decides |
| `baseVersion > version` | impossible for an honest client | `invalid VERSION_AHEAD` |

A create with an id that already exists is treated as a conflict with base 0.
Every conflict is stored in `conflicts` with the base, server, incoming and result data and one
decision per field, whatever the strategy decided.

## Three-way merge (FIELD_MERGE_LWW and FIELD_PRIORITY)

For each field the client sent, compare base -> server and base -> incoming:

| Server changed it? | Incoming changed it? | Decision (`winner`) |
|---|---|---|
| - | same value as server | `same`, nothing to do |
| yes | no (sent the base value back) | `server`: keep the newer value |
| no | yes | `merged`: take incoming |
| yes | yes, differently | **collision**: strategy picks |

Fields only the server changed are always kept. So edits to different fields never lose anything.

### Collision rules

- **FIELD_MERGE_LWW** (default): the incoming change wins, because it reached the server later.
  Ordering is by server arrival, never by device clocks, which can be wrong.
- **FIELD_PRIORITY**: compare the submitting client's `priority` with the priority of the client
  that last wrote *that field* (found by walking the version history). Higher wins; a tie falls
  back to later arrival.
- **REJECT**: nothing is written; outcome `rejected` (HTTP 409 on single-op endpoints). The client
  must pull and retry.

## Deletes

Under both merge strategies **delete wins**:

| Case | Result |
|---|---|
| stale delete vs concurrent update | record deleted; the updated data stays in the tombstone and history |
| stale update vs concurrent delete | stays deleted; the edit is kept in the conflict row |
| delete vs delete | no-op |

## Outcomes

| Outcome | When |
|---|---|
| `applied` | no conflict |
| `merged` | conflict, but no field collided |
| `conflict_resolved` | a field collided or a delete decided it |
| `rejected` | REJECT strategy |

If the resolved data equals what the server already has, no new version is written.

## Worked example (demo flow)

Task v1 `{title: "Buy milk", priority: 2}`. Both clients go offline.

1. A sets `title: "Buy bread"` -> `applied`, v2.
2. B (base v1) sets `title: "Buy oat milk", priority: 5`:
   - `priority`: only B changed it -> `merged`, 5.
   - `title`: both changed it -> collision, B arrived later -> `incoming`, "Buy oat milk".
   - outcome `conflict_resolved`, v3. "Buy bread" is kept in the conflict row and in history v2.
3. A pulls v3. Both clients hold identical data.

With FIELD_PRIORITY and A at priority 10, B at 1, step 2 gives `title: "Buy bread"` (A's field is
protected) and `priority: 5` (no collision).
