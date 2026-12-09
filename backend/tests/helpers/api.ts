import { randomUUID } from 'crypto';
import request from 'supertest';
import { createApp } from '../../src/app';

export const app = createApp();

export interface TestClient {
  id: string;
  key: string;
  auth: { Authorization: string };
}

export async function registerClient(name: string, priority = 0): Promise<TestClient> {
  const res = await request(app).post('/api/clients').send({ name, priority });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const { clientId, apiKey } = res.body.data;
  return { id: clientId, key: apiKey, auth: { Authorization: `Bearer ${apiKey}` } };
}

export const opId = () => `op-${randomUUID()}`;

export function push(client: TestClient, operations: unknown[], strategy?: string) {
  return request(app)
    .post('/api/sync/push')
    .set(client.auth)
    .send(strategy ? { operations, strategy } : { operations });
}

export function pull(client: TestClient, query: Record<string, string | number> = {}) {
  return request(app).get('/api/sync/pull').set(client.auth).query(query);
}

/** Creates a task through the single-op endpoint and returns the record. */
export async function createTask(client: TestClient, data: Record<string, unknown>, id?: string) {
  const res = await request(app)
    .post('/api/records')
    .set(client.auth)
    .send({ collection: 'tasks', data, ...(id ? { id } : {}) });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.record;
}
