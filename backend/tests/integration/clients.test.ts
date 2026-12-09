import request from 'supertest';
import { app, createTask, pull, registerClient } from '../helpers/api';
import { closeTestDb, resetTestDb, setupTestDb } from '../helpers/db';

beforeAll(setupTestDb);
beforeEach(resetTestDb);
afterAll(closeTestDb);

describe('POST /api/clients', () => {
  it('registers a client and returns the API key once', async () => {
    const res = await request(app).post('/api/clients').send({ name: 'Laptop A', priority: 10 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Laptop A', priority: 10 });
    expect(res.body.data.apiKey).toMatch(/^sg_[A-Za-z0-9_-]{43}$/);
    expect(res.body.data.clientId).toEqual(expect.any(String));
  });

  it('defaults priority to 0 and validates the name', async () => {
    const ok = await request(app).post('/api/clients').send({ name: 'Phone B' });
    expect(ok.body.data.priority).toBe(0);
    const bad = await request(app).post('/api/clients').send({ name: '' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('authentication', () => {
  it.each([
    ['no header', {}],
    ['wrong scheme', { Authorization: 'Basic abc' }],
    ['unknown key', { Authorization: 'Bearer sg_thisKeyDoesNotExist0000000000000000000000000' }],
  ])('rejects %s with 401', async (_label, headers) => {
    const res = await request(app).get('/api/clients/me').set(headers as Record<string, string>);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('protects sync and record routes', async () => {
    expect((await request(app).get('/api/sync/pull')).status).toBe(401);
    expect((await request(app).post('/api/sync/push').send({ operations: [] })).status).toBe(401);
    expect((await request(app).get('/api/records')).status).toBe(401);
  });
});

describe('GET /api/clients/me (client sync state)', () => {
  it('tracks the cursor and how far behind the client is', async () => {
    const a = await registerClient('A');
    const b = await registerClient('B');
    await createTask(a, { title: 'one' });
    await createTask(a, { title: 'two' });

    let me = await request(app).get('/api/clients/me').set(b.auth);
    expect(me.body.data).toMatchObject({ lastPullCursor: 0, changesBehind: 2, lastPullAt: null });

    const p = await pull(b);
    me = await request(app).get('/api/clients/me').set(b.auth);
    expect(me.body.data.lastPullCursor).toBe(p.body.data.nextCursor);
    expect(me.body.data.changesBehind).toBe(0);
    expect(me.body.data.serverCursor).toBe(p.body.data.serverCursor);
    expect(me.body.data.lastPullAt).not.toBeNull();
  });
});
