import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppDataSource } from '../../src/config/data-source';
import { app, createTask, registerClient, TestClient } from '../helpers/api';
import { closeTestDb, resetTestDb, setupTestDb } from '../helpers/db';

let a: TestClient;

beforeAll(setupTestDb);
beforeEach(async () => {
  await resetTestDb();
  a = await registerClient('Laptop A');
});
afterAll(closeTestDb);

describe('create / update / delete (single-op endpoints)', () => {
  it('creates a record at version 1', async () => {
    const res = await request(app)
      .post('/api/records')
      .set(a.auth)
      .send({ collection: 'tasks', data: { title: 'Buy milk', priority: 2, done: false, note: null } });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ outcome: 'applied', version: 1, conflict: null, error: null });
    expect(res.body.data.record).toMatchObject({
      collection: 'tasks',
      data: { title: 'Buy milk', priority: 2, done: false, note: null },
      version: 1,
      deleted: false,
      createdByClientId: a.id,
      updatedByClientId: a.id,
    });
  });

  it('accepts a client-generated id (offline create)', async () => {
    const id = randomUUID();
    const rec = await createTask(a, { title: 'offline' }, id);
    expect(rec.id).toBe(id);
  });

  it('updates as a patch and bumps the version', async () => {
    const rec = await createTask(a, { title: 'Buy milk', priority: 2 });
    const res = await request(app)
      .put(`/api/records/${rec.id}`)
      .set(a.auth)
      .send({ baseVersion: 1, data: { priority: 5 } });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ outcome: 'applied', version: 2 });
    expect(res.body.data.record.data).toEqual({ title: 'Buy milk', priority: 5 });
  });

  it('deletes as a tombstone and treats a repeat delete as a no-op', async () => {
    const rec = await createTask(a, { title: 'x' });
    const del = await request(app).delete(`/api/records/${rec.id}?baseVersion=1`).set(a.auth);
    expect(del.status).toBe(200);
    expect(del.body.data).toMatchObject({ outcome: 'applied', version: 2 });
    expect(del.body.data.record).toMatchObject({ deleted: true, data: { title: 'x' } });

    const again = await request(app).delete(`/api/records/${rec.id}?baseVersion=2`).set(a.auth);
    expect(again.body.data).toMatchObject({ outcome: 'applied', version: 2 });

    const get = await request(app).get(`/api/records/${rec.id}`).set(a.auth);
    expect(get.body.data).toMatchObject({ deleted: true, version: 2 });
  });

  it('keeps a version snapshot for every accepted change', async () => {
    const rec = await createTask(a, { title: 'v1' });
    await request(app).put(`/api/records/${rec.id}`).set(a.auth).send({ baseVersion: 1, data: { title: 'v2' } });
    await request(app).delete(`/api/records/${rec.id}?baseVersion=2`).set(a.auth);
    const rows = await AppDataSource.query(
      `SELECT version, op_type, deleted, data->>'title' AS title FROM record_versions WHERE record_id = $1 ORDER BY version`,
      [rec.id],
    );
    expect(rows).toEqual([
      { version: 1, op_type: 'create', deleted: false, title: 'v1' },
      { version: 2, op_type: 'update', deleted: false, title: 'v2' },
      { version: 3, op_type: 'delete', deleted: true, title: 'v2' },
    ]);
  });
});

describe('invalid operations', () => {
  it('returns 404 for update or delete of an unknown record', async () => {
    const id = randomUUID();
    const put = await request(app).put(`/api/records/${id}`).set(a.auth).send({ baseVersion: 1, data: { t: 1 } });
    expect(put.status).toBe(404);
    const del = await request(app).delete(`/api/records/${id}?baseVersion=1`).set(a.auth);
    expect(del.status).toBe(404);
  });

  it('rejects a baseVersion from the future', async () => {
    const rec = await createTask(a, { title: 'x' });
    const res = await request(app).put(`/api/records/${rec.id}`).set(a.auth).send({ baseVersion: 7, data: { title: 'y' } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VERSION_AHEAD');
  });

  it('refuses to update a deleted record', async () => {
    const rec = await createTask(a, { title: 'x' });
    await request(app).delete(`/api/records/${rec.id}?baseVersion=1`).set(a.auth);
    const res = await request(app).put(`/api/records/${rec.id}`).set(a.auth).send({ baseVersion: 2, data: { title: 'y' } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('RECORD_DELETED');
  });

  it('refuses a create that reuses an id from another collection', async () => {
    const rec = await createTask(a, { title: 'x' });
    const res = await request(app)
      .post('/api/records')
      .set(a.auth)
      .send({ id: rec.id, collection: 'notes', data: { body: 'y' } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('COLLECTION_MISMATCH');
  });

  it.each([
    ['nested object', { collection: 'tasks', data: { meta: { a: 1 } } }],
    ['array value', { collection: 'tasks', data: { tags: ['a'] } }],
    ['bad field name', { collection: 'tasks', data: { 'bad-name': 1 } }],
    ['bad collection', { collection: 'Tasks!', data: { a: 1 } }],
    ['missing data', { collection: 'tasks' }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await request(app).post('/api/records').set(a.auth).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('records invalid operations in the audit trail', async () => {
    await request(app).put(`/api/records/${randomUUID()}`).set(a.auth).send({ baseVersion: 1, data: { t: 1 } });
    const [row] = await AppDataSource.query(`SELECT outcome FROM operations WHERE client_id = $1`, [a.id]);
    expect(row.outcome).toBe('invalid');
  });
});

describe('Idempotency-Key header', () => {
  it('makes a retried create return the original result without a second record', async () => {
    const send = () =>
      request(app)
        .post('/api/records')
        .set(a.auth)
        .set('Idempotency-Key', 'retry-key-0001')
        .send({ collection: 'tasks', data: { title: 'once' } });
    const first = await send();
    const second = await send();
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({ outcome: 'duplicate', originalOutcome: 'applied' });
    expect(second.body.data.record.id).toBe(first.body.data.record.id);
    const [{ count }] = await AppDataSource.query(`SELECT COUNT(*)::int AS count FROM records`);
    expect(count).toBe(1);
  });
});

describe('GET /api/records', () => {
  it('lists records, hiding tombstones unless asked', async () => {
    const one = await createTask(a, { title: 'one' });
    await createTask(a, { title: 'two' });
    await request(app).delete(`/api/records/${one.id}?baseVersion=1`).set(a.auth);

    const visible = await request(app).get('/api/records?collection=tasks').set(a.auth);
    expect(visible.body.data.total).toBe(1);
    const all = await request(app).get('/api/records?includeDeleted=true').set(a.auth);
    expect(all.body.data.total).toBe(2);
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(app).get(`/api/records/${randomUUID()}`).set(a.auth);
    expect(res.status).toBe(404);
  });
});
