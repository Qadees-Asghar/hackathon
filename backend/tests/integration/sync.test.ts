import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppDataSource } from '../../src/config/data-source';
import { app, createTask, opId, pull, push, registerClient, TestClient } from '../helpers/api';
import { closeTestDb, resetTestDb, setupTestDb } from '../helpers/db';

let a: TestClient;
let b: TestClient;

beforeAll(setupTestDb);
beforeEach(async () => {
  await resetTestDb();
  a = await registerClient('Laptop A');
  b = await registerClient('Phone B');
});
afterAll(closeTestDb);

describe('POST /api/sync/push', () => {
  it('applies a batch in order: create then update of the same record', async () => {
    const id = randomUUID();
    const res = await push(a, [
      { operationId: opId(), type: 'create', recordId: id, collection: 'tasks', data: { title: 't', n: 1 } },
      { operationId: opId(), type: 'update', recordId: id, baseVersion: 1, data: { n: 2 } },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.data.results.map((r: { outcome: string; version: number }) => [r.outcome, r.version])).toEqual([
      ['applied', 1],
      ['applied', 2],
    ]);
    expect(res.body.data.results[1].record.data).toEqual({ title: 't', n: 2 });
    expect(res.body.data.serverCursor).toBe(res.body.data.results[1].record.changeSeq);
  });

  it('keeps going after an invalid operation in the same batch', async () => {
    const res = await push(a, [
      { operationId: opId(), type: 'update', recordId: randomUUID(), baseVersion: 1, data: { x: 1 } },
      { operationId: opId(), type: 'create', collection: 'tasks', data: { title: 'still created' } },
    ]);
    expect(res.body.data.results.map((r: { outcome: string }) => r.outcome)).toEqual(['invalid', 'applied']);
    expect(res.body.data.results[0].error.code).toBe('NOT_FOUND');
  });

  it('returns the stored result for a duplicate operationId and writes nothing', async () => {
    const op = { operationId: opId(), type: 'create', collection: 'tasks', data: { title: 'x' } };
    const first = await push(a, [op]);
    const second = await push(a, [op]);
    const r1 = first.body.data.results[0];
    const r2 = second.body.data.results[0];
    expect(r2).toEqual({ ...r1, outcome: 'duplicate', originalOutcome: 'applied' });
    const [{ count }] = await AppDataSource.query(`SELECT COUNT(*)::int AS count FROM operations`);
    expect(count).toBe(1);
  });

  it('treats the same operationId from two different clients as two operations', async () => {
    const shared = 'shared-op-id-0001';
    const ra = await push(a, [{ operationId: shared, type: 'create', collection: 'tasks', data: { t: 'a' } }]);
    const rb = await push(b, [{ operationId: shared, type: 'create', collection: 'tasks', data: { t: 'b' } }]);
    expect(ra.body.data.results[0].outcome).toBe('applied');
    expect(rb.body.data.results[0].outcome).toBe('applied');
  });

  it('updates the client last push time', async () => {
    await push(a, [{ operationId: opId(), type: 'create', collection: 'tasks', data: { t: 1 } }]);
    const me = await request(app).get('/api/clients/me').set(a.auth);
    expect(me.body.data.lastPushAt).not.toBeNull();
  });

  it('validates the batch', async () => {
    const empty = await push(a, []);
    expect(empty.status).toBe(400);
    const badType = await push(a, [{ operationId: opId(), type: 'upsert', recordId: randomUUID() }]);
    expect(badType.status).toBe(400);
    const missingBase = await push(a, [{ operationId: opId(), type: 'update', recordId: randomUUID(), data: { a: 1 } }]);
    expect(missingBase.status).toBe(400);
    const shortId = await push(a, [{ operationId: 'x', type: 'create', collection: 'tasks', data: {} }]);
    expect(shortId.status).toBe(400);
  });
});

describe('conflict detection (stale baseVersion)', () => {
  it('detects that B edited an old version and never silently overwrites A', async () => {
    const rec = await createTask(a, { title: 'Original', priority: 1 });

    const ra = await push(a, [{ operationId: opId(), type: 'update', recordId: rec.id, baseVersion: 1, data: { title: 'From A' } }]);
    expect(ra.body.data.results[0]).toMatchObject({ outcome: 'applied', version: 2 });

    // Phase 2: every strategy resolves as REJECT. Phase 3 replaces this with merging.
    const rb = await push(b, [{ operationId: opId(), type: 'update', recordId: rec.id, baseVersion: 1, data: { title: 'From B' } }], 'REJECT');
    const result = rb.body.data.results[0];
    expect(result).toMatchObject({ outcome: 'rejected', version: 2 });
    expect(result.record.data.title).toBe('From A');
    expect(result.conflict).toMatchObject({
      strategy: 'REJECT',
      baseVersion: 1,
      serverVersion: 2,
      fieldDecisions: [
        { field: 'title', base: 'Original', server: 'From A', incoming: 'From B', result: 'From A', winner: 'server' },
      ],
    });

    const [row] = await AppDataSource.query(`SELECT * FROM conflicts WHERE id = $1`, [result.conflict.conflictId]);
    expect(row).toMatchObject({ base_version: 1, server_version: 2, result_version: null, strategy: 'REJECT' });
    expect(row.incoming_data).toEqual({ title: 'From B' });
  });

  it('answers 409 on the single-op endpoint when a stale change is rejected', async () => {
    const rec = await createTask(a, { title: 'x' });
    await request(app).put(`/api/records/${rec.id}`).set(a.auth).send({ baseVersion: 1, data: { title: 'y' } });
    const res = await request(app).put(`/api/records/${rec.id}`).set(b.auth).send({ baseVersion: 1, data: { title: 'z' } });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details.outcome).toBe('rejected');
  });

  it('treats a create on an existing id as a stale change (base 0)', async () => {
    const rec = await createTask(a, { title: 'first' });
    const res = await push(b, [{ operationId: opId(), type: 'create', recordId: rec.id, collection: 'tasks', data: { title: 'second' } }]);
    expect(res.body.data.results[0]).toMatchObject({ outcome: 'rejected', conflict: { baseVersion: 0, serverVersion: 1 } });
  });

  it('detects a stale delete', async () => {
    const rec = await createTask(a, { title: 'x' });
    await push(a, [{ operationId: opId(), type: 'update', recordId: rec.id, baseVersion: 1, data: { title: 'y' } }]);
    const res = await push(b, [{ operationId: opId(), type: 'delete', recordId: rec.id, baseVersion: 1 }]);
    expect(res.body.data.results[0]).toMatchObject({ outcome: 'rejected', record: { deleted: false } });
  });
});

describe('GET /api/sync/pull', () => {
  it('gives a new client the full dataset, then only newer changes', async () => {
    await createTask(a, { title: 'one' });
    await createTask(a, { title: 'two' });

    const first = await pull(b);
    expect(first.body.data.changes.map((r: { data: { title: string } }) => r.data.title)).toEqual(['one', 'two']);
    expect(first.body.data.hasMore).toBe(false);

    const nothing = await pull(b);
    expect(nothing.body.data.changes).toEqual([]);
    expect(nothing.body.data.nextCursor).toBe(first.body.data.nextCursor);

    await createTask(a, { title: 'three' });
    const next = await pull(b);
    expect(next.body.data.changes.map((r: { data: { title: string } }) => r.data.title)).toEqual(['three']);
  });

  it('returns one entry per record with its latest state, including tombstones', async () => {
    const rec = await createTask(a, { title: 'v1' });
    await push(a, [{ operationId: opId(), type: 'update', recordId: rec.id, baseVersion: 1, data: { title: 'v2' } }]);
    await push(a, [{ operationId: opId(), type: 'delete', recordId: rec.id, baseVersion: 2 }]);
    const res = await pull(b);
    expect(res.body.data.changes).toHaveLength(1);
    expect(res.body.data.changes[0]).toMatchObject({ version: 3, deleted: true, data: { title: 'v2' } });
  });

  it('pages with limit and hasMore', async () => {
    for (let i = 0; i < 5; i += 1) await createTask(a, { i });
    const p1 = await pull(b, { limit: 2 });
    expect(p1.body.data).toMatchObject({ hasMore: true });
    expect(p1.body.data.changes).toHaveLength(2);
    const p2 = await pull(b, { limit: 2 });
    const p3 = await pull(b, { limit: 2 });
    expect(p3.body.data.hasMore).toBe(false);
    const seen = [...p1.body.data.changes, ...p2.body.data.changes, ...p3.body.data.changes].map((r: { data: { i: number } }) => r.data.i);
    expect(seen).toEqual([0, 1, 2, 3, 4]);
  });

  it('accepts an explicit since and never moves the stored cursor backwards', async () => {
    await createTask(a, { title: 'one' });
    const p = await pull(b);
    const replay = await pull(b, { since: 0 });
    expect(replay.body.data.changes).toHaveLength(1);
    const me = await request(app).get('/api/clients/me').set(b.auth);
    expect(me.body.data.lastPullCursor).toBe(p.body.data.nextCursor);
  });

  it('does not move the overall cursor on a collection-filtered pull', async () => {
    await createTask(a, { title: 'task' });
    await request(app).post('/api/records').set(a.auth).send({ collection: 'notes', data: { body: 'note' } });
    const filtered = await pull(b, { collection: 'notes' });
    expect(filtered.body.data.changes).toHaveLength(1);
    const full = await pull(b);
    expect(full.body.data.changes).toHaveLength(2);
  });

  it('lets a reconnecting client catch up from where it left off', async () => {
    const rec = await createTask(a, { title: 'v1', status: 'open' });
    await pull(b); // B synced, then went offline
    await push(a, [{ operationId: opId(), type: 'update', recordId: rec.id, baseVersion: 1, data: { status: 'done' } }]);
    await createTask(a, { title: 'new while B offline' });
    const res = await pull(b); // B reconnects
    expect(res.body.data.changes.map((r: { data: { title: string } }) => r.data.title)).toEqual(['v1', 'new while B offline']);
    expect(res.body.data.changes[0]).toMatchObject({ version: 2, data: { status: 'done' } });
  });
});

describe('concurrency (real parallel requests)', () => {
  it('20 simultaneous updates on the same base version: exactly one wins, nothing overwritten', async () => {
    const rec = await createTask(a, { counter: 0 });
    const writers = await Promise.all(Array.from({ length: 20 }, (_, i) => registerClient(`writer-${i}`)));

    const responses = await Promise.all(
      writers.map((w, i) =>
        push(w, [{ operationId: opId(), type: 'update', recordId: rec.id, baseVersion: 1, data: { counter: i + 1 } }], 'REJECT'),
      ),
    );
    const outcomes = responses.map((r) => r.body.data.results[0].outcome);
    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'rejected')).toHaveLength(19);

    const winner = responses.find((r) => r.body.data.results[0].outcome === 'applied')!;
    const final = await request(app).get(`/api/records/${rec.id}`).set(a.auth);
    expect(final.body.data.version).toBe(2);
    expect(final.body.data.data.counter).toBe(winner.body.data.results[0].record.data.counter);

    const [{ count }] = await AppDataSource.query(`SELECT COUNT(*)::int AS count FROM conflicts WHERE record_id = $1`, [rec.id]);
    expect(count).toBe(19);
  });

  it('the same operation retried in parallel is applied exactly once', async () => {
    const op = { operationId: opId(), type: 'create', collection: 'tasks', data: { title: 'retry storm' } };
    const responses = await Promise.all(Array.from({ length: 10 }, () => push(a, [op])));
    const outcomes = responses.map((r) => r.body.data.results[0].outcome).sort();
    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(9);
    const [{ count }] = await AppDataSource.query(`SELECT COUNT(*)::int AS count FROM records`);
    expect(count).toBe(1);
  });

  it('parallel writers on different records all succeed, and a concurrent puller never skips one', async () => {
    const total = 30;
    const seen = new Set<string>();
    let writing = true;

    const puller = (async () => {
      while (writing) {
        const res = await pull(b, { limit: 500 });
        for (const r of res.body.data.changes) seen.add(r.id);
      }
    })();

    const writes = await Promise.all(
      Array.from({ length: total }, (_, i) => push(a, [{ operationId: opId(), type: 'create', collection: 'tasks', data: { i } }])),
    );
    writing = false;
    await puller;
    // One last pull after all writes have committed.
    const last = await pull(b, { limit: 500 });
    for (const r of last.body.data.changes) seen.add(r.id);

    expect(writes.every((w) => w.body.data.results[0].outcome === 'applied')).toBe(true);
    expect(seen.size).toBe(total);

    const seqs: { change_seq: string }[] = await AppDataSource.query(`SELECT change_seq FROM records`);
    expect(new Set(seqs.map((s) => s.change_seq)).size).toBe(total);
  });
});
