import { randomUUID } from 'crypto';
import request from 'supertest';
import { openApiDocument } from '../../src/docs/openapi';
import { apiRouter } from '../../src/routes';
import { app, registerClient } from '../helpers/api';
import { closeTestDb, resetTestDb, setupTestDb } from '../helpers/db';

beforeAll(setupTestDb);
beforeEach(resetTestDb);
afterAll(closeTestDb);

type Layer = { regexp: RegExp; route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] } };

/** Lists "METHOD /path" for every route mounted on the API router (Express 4 internals). */
function servedRoutes(): string[] {
  const out: string[] = [];
  for (const layer of (apiRouter as unknown as { stack: Layer[] }).stack) {
    const mount = layer.regexp.source
      .replace('^', '')
      .replace('\\/?(?=\\/|$)', '')
      .replace(/\\\//g, '/');
    if (mount === '/docs') continue; // the docs themselves
    for (const sub of layer.handle.stack ?? []) {
      if (!sub.route) continue;
      const path = (mount + (sub.route.path === '/' ? '' : sub.route.path)).replace(/:(\w+)/g, '{$1}');
      for (const method of Object.keys(sub.route.methods)) out.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return out.sort();
}

function documentedRoutes(): string[] {
  const out: string[] = [];
  for (const [path, item] of Object.entries(openApiDocument.paths)) {
    for (const method of Object.keys(item)) out.push(`${method.toUpperCase()} ${path}`);
  }
  return out.sort();
}

describe('API documentation', () => {
  it('documents exactly the routes the server serves', () => {
    expect(servedRoutes().length).toBeGreaterThan(10);
    expect(documentedRoutes()).toEqual(servedRoutes());
  });

  it('every documented route is reachable (not a missing-route 404)', async () => {
    const c = await registerClient('docs-check');
    for (const route of documentedRoutes()) {
      const [method, path] = route.split(' ');
      const url = `/api${path.replace('{id}', randomUUID())}`;
      const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)
        [method.toLowerCase()](url)
        .set(c.auth);
      expect(`${route} -> ${res.body?.error?.message ?? 'ok'}`).not.toMatch(/Route not found/);
    }
  });

  it('serves the raw spec and the Swagger UI', async () => {
    const spec = await request(app).get('/api/docs/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.0.3');
    const ui = await request(app).get('/api/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });
});
