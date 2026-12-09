#!/usr/bin/env node
// Seed sample data through the public API: two clients and five tasks.
// Usage: node scripts/seed.mjs [apiBase]   (default http://localhost:4000/api)
const API = (process.argv[2] || 'http://localhost:4000/api').replace(/\/$/, '');

async function call(method, path, key, body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json.data;
}

const laptop = await call('POST', '/clients', null, { name: 'Seed Laptop', priority: 10 });
const phone = await call('POST', '/clients', null, { name: 'Seed Phone', priority: 1 });

const tasks = [
  { title: 'Write sync spec', status: 'done', priority: 1, assignee: 'alice' },
  { title: 'Build conflict engine', status: 'in_progress', priority: 1, assignee: 'bob' },
  { title: 'Prepare demo', status: 'open', priority: 2, assignee: 'carol' },
  { title: 'Buy milk', status: 'open', priority: 3, assignee: null },
  { title: 'Deploy to Render', status: 'open', priority: 2, assignee: 'alice' },
];
const operations = tasks.map((data, i) => ({
  operationId: `seed-${Date.now()}-${i}`,
  type: 'create',
  recordId: crypto.randomUUID(),
  collection: 'tasks',
  data,
}));
const { results } = await call('POST', '/sync/push', laptop.apiKey, { operations });
const pulled = await call('GET', '/sync/pull?limit=100', phone.apiKey);

console.log(`Seeded ${results.filter((r) => r.outcome === 'applied').length} tasks via ${API}`);
console.log(`Phone pulled ${pulled.changes.length} change(s)`);
console.log(`Laptop key (priority 10): ${laptop.apiKey}`);
console.log(`Phone key  (priority 1):  ${phone.apiKey}`);
