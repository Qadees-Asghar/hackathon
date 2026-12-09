# Presenting SyncGuard

A 5-minute demo plus answers to likely judge questions. Any team member should be able to run it.

## Before you start (2 minutes ahead)

- Server running: locally `docker compose up -d` then `cd backend && npm run dev`, or the Render URL.
  On Render free tier, open `/api/health` a minute early to wake it.
- Tabs open: `/demo`, `/api/docs`, and a terminal in the repo root.
- Backup if the network fails: everything runs locally; `scripts/demo.sh` needs no browser.

## The 5-minute script

| Time | Do | Say |
|---|---|---|
| 0:00 | README "How SyncGuard meets the challenge" | "Six requirements, each mapped to code and to a test that proves it. 91 tests run in CI against real Postgres." |
| 0:40 | `/demo`, click **Reset devices**, add task "Buy milk" on Laptop A, **Sync now** on Phone B | "Two devices, each a real client with its own API key and its own local copy." |
| 1:20 | **Go offline** on both. A: title "Buy bread". B: title "Buy oat milk", priority 5 | "Both edit the same task offline, both based on version 1. Note the pending changes counter." |
| 2:00 | A **Go online**, then B **Go online**. Point at B's log: `conflict_resolved -> v3` | "The server saw B's change was based on an outdated version, so it did not blindly overwrite." |
| 2:30 | Conflict log | "Field by field: priority only B changed, so it merged. Title both changed; under the default strategy the later arrival wins. A's value is not lost: it is stored here and in the version history." |
| 3:10 | Strategy -> FIELD_PRIORITY, repeat the offline edit with a new task | "Same situation, different rule: Laptop A has priority 10, so its title survives; B's other field still merges." |
| 3:50 | Strategy -> REJECT, repeat | "Strict mode: nothing stale is written; the client must pull and retry." |
| 4:20 | `/api/docs`, show `GET /conflicts`, `GET /audit`, `GET /records/{id}/history` | "Full audit: every operation with its outcome, every conflict with all three versions." |
| 4:45 | Close | "Built test-first: parallel-writer tests prove exactly one winner among 20 simultaneous edits, retries are applied once, and pull never skips a change." |

## Likely questions

**Why not use timestamps for last-write-wins?** Device clocks drift and can be set wrong, so a
device could "win" just by having a fast clock. We order by arrival at the server, which every
client agrees on. Limitation, stated openly: someone who edited first but synced later wins.

**How do you detect a conflict?** Every update carries `baseVersion`, the version the client last
saw. In one transaction we lock the row (`SELECT ... FOR UPDATE`) and compare. Equal: apply.
Lower: someone else changed it first, so the conflict engine decides. Higher: invalid.

**What if two requests arrive at the same instant?** Each operation runs in one transaction under
a Postgres advisory lock, so writes are serialised. Test: 20 parallel updates on the same version
give exactly 1 applied and 19 conflicts, with no lost update.

**How does a client know what changed?** A global sequence number (`change_seq`) is stamped on every
change. Each client's last position is stored on the server; `GET /sync/pull` returns everything
after it, including deletes (tombstones). Because writes are serialised, a change can never commit
"behind" the cursor and be skipped. A test runs a puller during 30 parallel writes and sees all 30.

**What happens on a network retry?** Every operation has a client-generated `operationId`. A repeat
returns the stored result as `duplicate` and writes nothing. Test: 10 identical requests in
parallel create exactly 1 record.

**Why field-level merge instead of whole-record?** Two people editing different fields of a task
should both win. Whole-record LWW would silently drop one person's work. We compare each field
against the common base version (three-way merge), so only real collisions need a rule.

**How do deletes interact with edits?** Delete wins over a concurrent edit, in either order, and
the losing edit is kept in the conflict log. A deleted record stays as a tombstone so offline
devices learn about it on their next pull.

**Does it scale?** Writes are serialised by one lock, which is simple and provably correct.
We have not benchmarked throughput; it is ample for this demo. The next step would be per-collection locks or a
partitioned change feed; reads and pulls are not serialised.

**Security?** API keys are random 32-byte secrets; only a SHA-256 hash is stored and the key is
shown once. Input is validated with Zod (flat records, size limits), rate limiting, helmet
headers, no secrets in the repo, `main` protected by required CI.

**What would you add next?** Live push to clients (WebSocket or SSE) instead of polling, per-user
authentication on top of device keys, text-level merge for long fields.

## Team roles to mention

- Qadees: architecture, sync and conflict engine, API, deployment.
- Hozaifa: test scenario catalogue, conflict worked examples, deployment trial.
- Fill in the other members' contributions before presenting.
