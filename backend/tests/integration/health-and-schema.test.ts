import request from 'supertest';
import { createApp } from '../../src/app';
import { AppDataSource } from '../../src/config/data-source';
import { closeTestDb, setupTestDb } from '../helpers/db';

const app = createApp();

beforeAll(setupTestDb);
afterAll(closeTestDb);

describe('GET /api/health', () => {
  it('reports ok when the database is reachable', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { status: 'ok', db: 'ok' } });
  });
});

describe('error envelope', () => {
  it('returns the documented 404 shape for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route not found: GET /api/does-not-exist' },
    });
  });

  it('returns 400 MALFORMED_JSON for an unparseable body', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
  });
});

describe('schema v1', () => {
  it('creates every table in docs/DATABASE.md', async () => {
    const rows: { table_name: string }[] = await AppDataSource.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const tables = rows.map((r) => r.table_name);
    for (const t of ['clients', 'records', 'record_versions', 'operations', 'conflicts']) {
      expect(tables).toContain(t);
    }
  });

  it('has a global change sequence that only increases', async () => {
    const [a] = await AppDataSource.query(`SELECT nextval('record_change_seq') AS v`);
    const [b] = await AppDataSource.query(`SELECT nextval('record_change_seq') AS v`);
    expect(Number(b.v)).toBeGreaterThan(Number(a.v));
  });

  it('rejects a second operation with the same (client, operationId)', async () => {
    const [client] = await AppDataSource.query(
      `INSERT INTO clients (name, api_key_hash, api_key_prefix)
       VALUES ('schema-test', md5(random()::text) || md5(random()::text), 'sg_test') RETURNING id`,
    );
    const insertOp = () =>
      AppDataSource.query(
        `INSERT INTO operations (client_id, operation_id, op_type, outcome, response)
         VALUES ($1, 'op-dup-1', 'create', 'invalid', '{}')`,
        [client.id],
      );
    await insertOp();
    await expect(insertOp()).rejects.toThrow(/uq_operations_client_operation/);
    await AppDataSource.query(`DELETE FROM clients WHERE id = $1`, [client.id]);
  });

  it('rejects a record version below 1', async () => {
    await expect(
      AppDataSource.query(
        `INSERT INTO records (id, collection, data, version, change_seq)
         VALUES (gen_random_uuid(), 'tasks', '{}', 0, nextval('record_change_seq'))`,
      ),
    ).rejects.toThrow(/ck_records_version_positive/);
  });
});
