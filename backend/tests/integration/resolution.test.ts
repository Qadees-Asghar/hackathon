import { randomUUID } from 'crypto';
import request from 'supertest';
import { app, createTask, opId, pull, push, registerClient, TestClient } from '../helpers/api';
import { closeTestDb, resetTestDb, setupTestDb } from '../helpers/db';

beforeAll(setupTestDb);
beforeEach(resetTestDb);
afterAll(closeTestDb);

const update = (c: TestClient, recordId: string, baseVersion: number, data: Record<string, unknown>, strategy?: string) =>
  push(c, [{ operationId: opId(), type: 'update', recordId, baseVersion, data }], strategy).then((r) => r.body.data.results[0]);

describe('demo flow (docs/API_CONTRACT.md section 3)', () => {
  it('two offline clients edit the same task and converge with nothing lost', async () => {
    const a = await registerClient('Laptop A');
    const b = await registerClient('Phone B');

    const rec = await createTask(a, { title: 'Buy milk', priority: 2 });
    const bPull = await pull(b);
    expect(bPull.body.data.changes[0]).toMatchObject({ id: rec.id, version: 1 });

    // Both offline. A syncs first.
    const ra = await update(a, rec.id, 1, { title: 'Buy bread' });
    expect(ra).toMatchObject({ outcome: 'applied', version: 2 });

    // B syncs its stale edit.
    const rb = await update(b, rec.id, 1, { title: 'Buy oat milk', priority: 5 });
    expect(rb).toMatchObject({ outcome: 'conflict_resolved', version: 3 });
    expect(rb.record.data).toEqual({ title: 'Buy oat milk', priority: 5 });
    expect(rb.conflict.strategy).toBe('FIELD_MERGE_LWW');
    const byField = Object.fromEntries(rb.conflict.fieldDecisions.map((d: { field: string }) => [d.field, d]));
    expect(byField.title).toMatchObject({ base: 'Buy milk', server: 'Buy bread', incoming: 'Buy oat milk', winner: 'incoming' });
    expect(byField.priority).toMatchObject({ base: 2, server: 2, incoming: 5, winner: 'merged' });

    // A pulls and now holds the same data as B.
    const aPull = await pull(a);
    const latest = aPull.body.data.changes.find((r: { id: string }) => r.id === rec.id);
    expect(latest).toMatchObject({ version: 3, data: { title: 'Buy oat milk', priority: 5 } });

    // The losing value is not lost: it is in the conflict record and the history.
    const conflicts = await request(app).get(`/api/conflicts?recordId=${rec.id}`).set(a.auth);
    expect(conflicts.body.data.items).toHaveLength(1);
    expect(conflicts.body.data.items[0]).toMatchObject({
      clientName: 'Phone B',
      baseVersion: 1,
      serverVersion: 2,
      resultVersion: 3,
      serverData: { title: 'Buy bread', priority: 2 },
      incomingData: { title: 'Buy oat milk', priority: 5 },
      resultData: { title: 'Buy oat milk', priority: 5 },
    });

    const history = await request(app).get(`/api/records/${rec.id}/history`).set(a.auth);
    expect(history.body.data.versions.map((v: { data: { title: string } }) => v.data.title)).toEqual([
      'Buy milk',
      'Buy bread',
      'Buy oat milk',
    ]);
  });
});

describe('FIELD_MERGE_LWW (default)', () => {
  it('merges edits to different fields without declaring a collision', async () => {
    const a = await registerClient('A');
    const b = await registerClient('B');
    const rec = await createTask(a, { title: 't', status: 'open', assignee: null });
    await update(a, rec.id, 1, { status: 'done' });
    const rb = await update(b, rec.id, 1, { assignee: 'Ali' });
    expect(rb).toMatchObject({ outcome: 'merged', version: 3 });
    expect(rb.record.data).toEqual({ title: 't', status: 'done', assignee: 'Ali' });
  });

  it('writes no new version when the stale edit matches the server', async () => {
    const a = await registerClient('A');
    const b = await registerClient('B');
    const rec = await createTask(a, { status: 'open' });
    await update(a, rec.id, 1, { status: 'done' });
    const rb = await update(b, rec.id, 1, { status: 'done' });
    expect(rb).toMatchObject({ outcome: 'merged', version: 2 });
    const history = await request(app).get(`/api/records/${rec.id}/history`).set(a.auth);
    expect(history.body.data.versions).toHaveLength(2);
  });
});

describe('FIELD_PRIORITY', () => {
  it('a lower-priority client cannot overwrite a field set by a higher-priority one', async () => {
    const manager = await registerClient('Manager', 10);
    const intern = await registerClient('Intern', 1);
    const rec = await createTask(manager, { status: 'open', note: '' });
    await update(manager, rec.id, 1, { status: 'blocked' });

    const r = await update(intern, rec.id, 1, { status: 'done', note: 'finished' }, 'FIELD_PRIORITY');
    expect(r).toMatchObject({ outcome: 'conflict_resolved', version: 3 });
    expect(r.record.data).toEqual({ status: 'blocked', note: 'finished' });
    const status = r.conflict.fieldDecisions.find((d: { field: string }) => d.field === 'status');
    expect(status).toMatchObject({ winner: 'server', incoming: 'done', result: 'blocked' });
  });

  it('a higher-priority client wins the collision', async () => {
    const manager = await registerClient('Manager', 10);
    const intern = await registerClient('Intern', 1);
    const rec = await createTask(intern, { status: 'open' });
    await update(intern, rec.id, 1, { status: 'done' });
    const r = await update(manager, rec.id, 1, { status: 'blocked' }, 'FIELD_PRIORITY');
    expect(r.record.data.status).toBe('blocked');
  });

  it('judges each field by whoever actually wrote it', async () => {
    const high = await registerClient('High', 10);
    const low = await registerClient('Low', 1);
    const mid = await registerClient('Mid', 5);
    const rec = await createTask(high, { status: 'open', title: 't' });
    await update(high, rec.id, 1, { status: 'blocked' }); // v2: status by priority 10
    await update(low, rec.id, 2, { title: 'renamed' }); //    v3: title by priority 1 (last writer)

    const r = await update(mid, rec.id, 1, { status: 'done', title: 'mine' }, 'FIELD_PRIORITY');
    expect(r.record.data).toEqual({ status: 'blocked', title: 'mine' });
  });
});

describe('deletes under merge strategies', () => {
  it('a stale delete still deletes, keeping the concurrent edit in the tombstone', async () => {
    const a = await registerClient('A');
    const b = await registerClient('B');
    const rec = await createTask(a, { title: 'x' });
    await update(a, rec.id, 1, { title: 'edited' });
    const r = (await push(b, [{ operationId: opId(), type: 'delete', recordId: rec.id, baseVersion: 1 }])).body.data.results[0];
    expect(r).toMatchObject({ outcome: 'conflict_resolved', version: 3, record: { deleted: true, data: { title: 'edited' } } });
  });

  it('a stale edit to a deleted record does not resurrect it', async () => {
    const a = await registerClient('A');
    const b = await registerClient('B');
    const rec = await createTask(a, { title: 'x' });
    await push(a, [{ operationId: opId(), type: 'delete', recordId: rec.id, baseVersion: 1 }]);
    const r = await update(b, rec.id, 1, { title: 'too late' });
    expect(r).toMatchObject({ outcome: 'conflict_resolved', version: 2, record: { deleted: true } });
    const conflicts = await request(app).get(`/api/conflicts?recordId=${rec.id}`).set(a.auth);
    expect(conflicts.body.data.items[0].incomingData).toEqual({ title: 'too late' });
  });
});

describe('GET /api/audit', () => {
  it('lists every operation newest first, with outcome and conflict link, and filters', async () => {
    const a = await registerClient('A');
    const b = await registerClient('B');
    const rec = await createTask(a, { title: 'x' });
    await update(a, rec.id, 1, { title: 'y' });
    await update(b, rec.id, 1, { title: 'z' });
    await update(b, randomUUID(), 1, { title: 'nope' });

    const all = await request(app).get('/api/audit').set(a.auth);
    expect(all.status).toBe(200);
    expect(all.body.data.items.map((i: { outcome: string }) => i.outcome)).toEqual([
      'invalid',
      'conflict_resolved',
      'applied',
      'applied',
    ]);
    const resolved = all.body.data.items[1];
    expect(resolved).toMatchObject({ clientName: 'B', type: 'update', baseVersion: 1, resultVersion: 3, payload: { title: 'z' } });
    expect(resolved.conflictId).toEqual(expect.any(String));

    const forB = await request(app).get(`/api/audit?clientId=${b.id}&outcome=invalid`).set(a.auth);
    expect(forB.body.data.items).toHaveLength(1);
    const forRecord = await request(app).get(`/api/audit?recordId=${rec.id}&limit=1`).set(a.auth);
    expect(forRecord.body.data.items).toHaveLength(1);
  });

  it('validates filters', async () => {
    const a = await registerClient('A');
    expect((await request(app).get('/api/audit?outcome=bogus').set(a.auth)).status).toBe(400);
    expect((await request(app).get('/api/audit?limit=500').set(a.auth)).status).toBe(400);
    expect((await request(app).get('/api/conflicts?recordId=nope').set(a.auth)).status).toBe(400);
  });

  it('requires a client key', async () => {
    expect((await request(app).get('/api/audit')).status).toBe(401);
    expect((await request(app).get('/api/conflicts')).status).toBe(401);
  });
});

describe('GET /api/records/:id/history', () => {
  it('returns 404 for an unknown record', async () => {
    const a = await registerClient('A');
    expect((await request(app).get(`/api/records/${randomUUID()}/history`).set(a.auth)).status).toBe(404);
  });
});

describe('concurrency with merging', () => {
  it('10 parallel stale edits to different fields all land, nothing lost', async () => {
    const a = await registerClient('A');
    const rec = await createTask(a, { seed: 0 });
    const writers = await Promise.all(Array.from({ length: 10 }, (_, i) => registerClient(`w${i}`)));
    const results = await Promise.all(writers.map((w, i) => update(w, rec.id, 1, { [`f${i}`]: i })));
    expect(results.filter((r) => r.outcome === 'applied')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'merged')).toHaveLength(9);

    const final = await request(app).get(`/api/records/${rec.id}`).set(a.auth);
    expect(final.body.data.version).toBe(11);
    for (let i = 0; i < 10; i += 1) expect(final.body.data.data[`f${i}`]).toBe(i);
  });
});
