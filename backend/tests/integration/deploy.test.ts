import request from 'supertest';
import { app } from '../helpers/api';
import { closeTestDb, setupTestDb } from '../helpers/db';

beforeAll(setupTestDb);
afterAll(closeTestDb);

describe('deployment behaviour', () => {
  it('sends the bare host URL to the API docs', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/api/docs/');
  });

  it('reports a healthy database for the host health check', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ok', db: 'ok' });
  });
});
