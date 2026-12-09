# SyncGuard - Conflict Resolution

Status: DRAFT. Written before the conflict engine exists. Nothing here has been implemented or run.
Source of truth: `docs/PLAN.md` sections D5 to D9. The worked examples in section 4 are meant to
become unit-test fixtures for `backend/src/modules/conflict/`.

## 1. When a conflict happens

Every push op carries a `baseVersion`: the record version the client last saw. Inside one
transaction the server locks the record row (`SELECT ... FOR UPDATE`) and compares:

- `baseVersion` equals the current `version`: fast-forward. The change is applied as-is.
  Outcome `applied`.
- `baseVersion` differs from the current `version`: conflict. The server runs a three-way merge
  using the selected strategy.

The row lock means two requests with the same base cannot both fast-forward. The second one
always sees the first one's version and goes through conflict resolution.

## 2. The three-way merge

The server keeps every accepted version in `record_versions`, so it can look up the data the client
based its change on. For each field it compares three values:

| Value | Meaning |
|---|---|
| base | The field at `baseVersion` (from `record_versions`) |
| server | The field in the current record |
| incoming | The field in the client's op |

Per field:

| Changed on server side (server != base) | Changed on incoming side (incoming != base) | Result |
|---|---|---|
| No | No | Keep base |
| Yes | No | Keep server |
| No | Yes | Take incoming |
| Yes | Yes, same value as server | Keep that value. Not a real collision |
| Yes | Yes, different value | True collision. The strategy decides |

### 2.1 FIELD_MERGE_LWW (default)

A true collision goes to the write that **arrived at the server later**. In practice this is
always the incoming op, because the server value was committed earlier. The losing value is
stored in the conflict record.

### 2.2 FIELD_PRIORITY

A true collision goes to the client with the higher `priority` integer (stored on the `clients`
table). If both clients have equal priority, it falls back to LWW (the incoming op wins).
PLAN D6 also mentions an optional per-field override (for example, `status` owned by a manager
client). That override is not covered in the examples below.

### 2.3 Delete rules (both strategies)

| Situation | Rule |
|---|---|
| Update vs delete, in either arrival order | Delete wins. The losing edit is kept in the conflict record |
| Delete vs delete | Idempotent. The record stays deleted |
| Create with an id that already exists, different `operationId` | Treated as an update with `baseVersion` 0, then merged as normal |
| Same `(client, operationId)` sent again | Duplicate. The stored response is returned unchanged and nothing is modified |

Delete wins regardless of client priority. PLAN D7 states the rule without reference to a
strategy.

## 3. Limitations

These should be stated openly in the demo and README.

1. **Arrival order is not real-world edit order.** Under LWW, "later" means "reached the server
   later". A user who edited first but stayed offline longer will overwrite a user who edited
   afterwards but was online. Device clocks are deliberately ignored, because clock skew between
   devices makes them unreliable (PLAN D3, D6).
2. **The merge is per field, not inside a value.** If two clients edit different words of the
   same `title`, that is a collision on `title` and one whole value loses. There is no text-level
   merge.
3. **Records are flat.** Nested objects are rejected (PLAN D2), so a field is always a single
   string, number, boolean or null.
4. **Priority is per client, not per edit.** A high-priority client always wins collisions even
   if its value is older. Equal priorities fall back to LWW.
5. **Delete wins can discard a large offline edit.** The losing edit is not lost from the audit.
   It is kept in the `conflicts` row and in `record_versions` where it was accepted, but it is not
   restored automatically.
6. **Only one strategy applies per op.** Strategies are never mixed inside one merge (PLAN D6).

## 4. Worked examples

### 4.1 Common setup

Unless an example says otherwise:

- Collection `tasks`, record `R1`.
- Base record v1: `{title:"Write spec", status:"todo", priority:"medium", assignee:"alice"}`,
  `deleted` false.
- Client A: client `priority` = 1. Client B: client `priority` = 5.
- Both clients pulled v1 before going offline. Both push with `baseVersion` 1.
- "First" and "second" refer to arrival order at the server. The first push always
  fast-forwards to v2.
- Client changes list only the fields the client changed.

The task field `priority` ("low", "medium", "high") is record data. It is unrelated to the
client `priority` integer.

**Version assumption used below:** a new version is created only when the record's data or
`deleted` flag actually changes. PLAN B3 lists phantom versions as a bug. This is still an open
question (section 5, Q1). Where it matters, the example says "no new version".

**Field decision reasons** are written with a proposed vocabulary: `server_only`,
`incoming_only`, `same_value`, `lww_later_arrival`, `priority`, `delete_wins`. The real names
are TBD. Unchanged fields are not listed.

### E1. Different fields

| | |
|---|---|
| Client A change | `status`: todo -> in_progress |
| Client B change | `assignee`: alice -> bob |
| Arrival order | A first, B second |
| After first push | v2 `{title:"Write spec", status:"in_progress", priority:"medium", assignee:"alice"}` |
| FIELD_MERGE_LWW | `{title:"Write spec", status:"in_progress", priority:"medium", assignee:"bob"}` |
| FIELD_PRIORITY | Same as LWW. There is no collision, so priority is never consulted |
| Final version | v3 |
| Field decisions | `status`: server_only (keep "in_progress"). `assignee`: incoming_only (take "bob") |

### E2. Same field, different values (strategies disagree)

| | |
|---|---|
| Client A change | `title`: "Write spec" -> "Spec (A)" |
| Client B change | `title`: "Write spec" -> "Spec (B)" |
| Arrival order | B first, A second |
| After first push | v2 `{title:"Spec (B)", status:"todo", priority:"medium", assignee:"alice"}` |
| FIELD_MERGE_LWW | `title` = "Spec (A)". A arrived later. Result v3 |
| FIELD_PRIORITY | `title` = "Spec (B)". B priority 5 > A priority 1. Data equals v2, so no new version: stays v2 |
| Final version | LWW: v3. PRIORITY: v2 |
| Field decisions | `title`: server "Spec (B)", incoming "Spec (A)". LWW: winner incoming, lww_later_arrival. PRIORITY: winner server, priority |

Variants:

- If the arrival order is reversed (A first, B second), both strategies pick "Spec (B)": B
  arrived later and also has the higher priority.
- If A and B had equal priority, FIELD_PRIORITY falls back to LWW and picks "Spec (A)".

### E3. Mixed: one collision plus clean merges (the stage demo)

| | |
|---|---|
| Client A change | `title` -> "Spec (A)", `status` -> in_progress |
| Client B change | `title` -> "Spec (B)", `priority` -> high |
| Arrival order | B first, A second |
| After first push | v2 `{title:"Spec (B)", status:"todo", priority:"high", assignee:"alice"}` |
| FIELD_MERGE_LWW | `{title:"Spec (A)", status:"in_progress", priority:"high", assignee:"alice"}` |
| FIELD_PRIORITY | `{title:"Spec (B)", status:"in_progress", priority:"high", assignee:"alice"}` |
| Final version | v3 under both (data changes in both because of `status`) |
| Field decisions | `title`: collision. LWW: incoming, lww_later_arrival. PRIORITY: server, priority<br>`status`: incoming_only<br>`priority`: server_only |

### E4. Both sides set the same value

| | |
|---|---|
| Client A change | `status`: todo -> done |
| Client B change | `status`: todo -> done |
| Arrival order | A first, B second |
| After first push | v2 `{title:"Write spec", status:"done", priority:"medium", assignee:"alice"}` |
| FIELD_MERGE_LWW | Same as v2. Not a collision |
| FIELD_PRIORITY | Same as v2. Not a collision |
| Final version | v2. No new version, because nothing changed |
| Field decisions | `status`: same_value ("done") |

The base was stale, so a conflict is detected even though nothing collides. Whether this writes a
`conflicts` row, and which outcome B receives (`merged` or another), is TBD (Q2).

### E5. Update vs delete, delete arrives first

| | |
|---|---|
| Client A change | Delete R1 |
| Client B change | `title` -> "Spec (B)" |
| Arrival order | A first, B second |
| After first push | v2: `deleted` true, data unchanged from v1 |
| FIELD_MERGE_LWW | Delete wins. Record stays deleted. B's title is not applied |
| FIELD_PRIORITY | Delete wins, even though B has the higher priority |
| Final version | v2. No new version |
| Field decisions | Record level: delete_wins. Losing edit `{title:"Spec (B)"}` stored in the `conflicts` row as incoming data |

### E6. Update vs delete, delete arrives second

| | |
|---|---|
| Client A change | Delete R1 |
| Client B change | `title` -> "Spec (B)" |
| Arrival order | B first, A second |
| After first push | v2 `{title:"Spec (B)", status:"todo", priority:"medium", assignee:"alice"}`, not deleted |
| FIELD_MERGE_LWW | Delete wins. Record becomes a tombstone |
| FIELD_PRIORITY | Delete wins, even though A has the lower priority |
| Final version | v3, `deleted` true |
| Field decisions | Record level: delete_wins. B's edit was accepted as v2, so it remains in `record_versions` and in the `conflicts` row as server data |

Whether the tombstone keeps B's v2 data or keeps the data the deleting client saw (v1) is TBD (Q4).
This example assumes it keeps the current data (v2).

### E7. Delete vs delete

| | |
|---|---|
| Client A change | Delete R1 |
| Client B change | Delete R1 |
| Arrival order | A first, B second |
| After first push | v2: `deleted` true |
| FIELD_MERGE_LWW | Record stays deleted. B's delete changes nothing |
| FIELD_PRIORITY | Same |
| Final version | v2 |
| Field decisions | None. B's outcome, and whether a `conflicts` row is written, are TBD (Q3) |

### E8. Create with an id that already exists

Setup differs from 4.1: R1 does not exist yet. Both clients generated the same id offline (for
example a seeded id or a copied record).

| | |
|---|---|
| Client B change | Create R1 `{title:"Write spec", status:"todo", priority:"medium", assignee:"alice"}` |
| Client A change | Create R1 `{title:"Write spec", status:"in_progress", priority:"medium", assignee:"carol"}`, different `operationId` |
| Arrival order | B first, A second |
| After first push | v1 = B's data |
| How A is handled | Treated as an update with `baseVersion` 0. Assumption: the base at v0 is an empty record, so every field counts as changed on both sides (Q5) |
| FIELD_MERGE_LWW | `{title:"Write spec", status:"in_progress", priority:"medium", assignee:"carol"}` |
| FIELD_PRIORITY | B wins both collisions. Data equals v1, so no new version |
| Final version | LWW: v2. PRIORITY: v1 |
| Field decisions | `title`: same_value. `priority`: same_value<br>`status`: collision todo vs in_progress<br>`assignee`: collision alice vs carol<br>LWW: both to incoming, lww_later_arrival. PRIORITY: both to server, priority |

If A resends its create with the same `operationId` it used before, that is a duplicate (E10), not
this case.

### E9. Stale client, two versions behind

| | |
|---|---|
| Client B changes (online) | Push 1: `status` -> in_progress (v2). Push 2: `title` -> "Spec v3 (B)" (v3), with base 2 |
| Client A change (offline since v1) | `title` -> "Spec (A)", `assignee` -> carol, `baseVersion` 1 |
| Arrival order | B, B, then A |
| Server before A | v3 `{title:"Spec v3 (B)", status:"in_progress", priority:"medium", assignee:"alice"}` |
| Merge inputs | base = v1 from `record_versions` (not v2, not v3). Server changed `status`, `title`. A changed `title`, `assignee` |
| FIELD_MERGE_LWW | `{title:"Spec (A)", status:"in_progress", priority:"medium", assignee:"carol"}` |
| FIELD_PRIORITY | `{title:"Spec v3 (B)", status:"in_progress", priority:"medium", assignee:"carol"}` |
| Final version | v4 under both (`assignee` changes in both) |
| Field decisions | `status`: server_only. `assignee`: incoming_only<br>`title`: collision, server "Spec v3 (B)" vs incoming "Spec (A)". LWW: incoming. PRIORITY: server<br>Conflict row: `base_version` 1, `server_version` 3, `result_version` 4 |

Test point: if the engine wrongly used the current version (v3) as the base, it would see no
server-side changes. It would then overwrite `title` without detecting the collision, and no
decision would be recorded.

### E10. Duplicate retry

| | |
|---|---|
| Client A change | Op `a-7`: `status` -> done, `baseVersion` 1 |
| Sequence | 1. A sends `a-7`. Server applies it: v2, outcome `applied`. The response is lost on the network<br>2. B pushes `title` -> "Spec (B)" with base 2: applied, v3<br>3. A retries `a-7` with the identical body |
| Server response to step 3 | The exact stored response from step 1: outcome as stored, version 2. Conflict detection does not run, even though base 1 is now stale |
| FIELD_MERGE_LWW | No change |
| FIELD_PRIORITY | No change |
| Final version | v3 (from B). The retry creates no version |
| Field decisions | None. No `conflicts` row |

Whether the retry's response says `applied` (stored verbatim) or `duplicate` is TBD (Q6).

## 5. Answers from the implementation

The engine (`backend/src/modules/conflict/resolve.ts`, unit tests in `backend/tests/unit/resolve.test.ts`)
settled every open question. The examples above match it.

| # | Answer |
|---|---|
| Q1 | No new version when the resolved data equals the server data (E2 PRIORITY, E4, E5, E7, E8 PRIORITY). |
| Q2 | `merged` = stale base, no field collided. `conflict_resolved` = at least one field collided, or a delete decided it. A `conflicts` row is written for **every** stale base, including `merged`. |
| Q3 | Second delete with a stale base: outcome `merged`, no new version, `conflicts` row written. With the current base: `applied`, no new version, no conflict. |
| Q4 | The tombstone keeps the latest data (v2 in E6). |
| Q5 | No base data: a field the server has counts as changed on the server side, so differing values collide and equal values are `same` (E8 as written). |
| Q6 | Outcome `duplicate`, plus `originalOutcome` holding the first outcome; the rest of the stored response is unchanged. |
| Q7 | Per field: the client that last wrote **that field** after the base version (found by walking `record_versions`). Ties fall back to later arrival. |
| Q8 | Patch: send only changed fields. If a client sends a field with its unchanged base value while the server changed it, the server value is kept (not a collision). |
| Q9 | Absent = unchanged. Removing a field is not supported in v1. |
| Q10 | `winner` values in the API: `incoming`, `server`, `merged` (only incoming changed it), `same` (both hold the same value). Delete decisions appear as the pseudo-field `_deleted`. `reason` is a readable sentence. Labels used above map as: same_value -> `same`, lww_later_arrival -> `incoming`, priority -> `incoming`/`server`, delete_wins -> `_deleted`. |