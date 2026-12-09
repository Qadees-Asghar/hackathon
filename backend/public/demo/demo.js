// SyncGuard two-device demo. Plain JS, talks only to the public API (docs/API_CONTRACT.md).
'use strict';

const API = '/api';
const FIELDS = ['title', 'status', 'priority'];
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const uuid = () => crypto.randomUUID();

async function call(method, path, key, body) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error?.message || `HTTP ${res.status}`);
  return json.data;
}

class Device {
  constructor(index, name, priority) {
    Object.assign(this, { index, name, priority, key: null, online: true, records: new Map(), queue: [], log: [] });
    this.el = $(`#dev-${index}`);
  }

  async register() {
    const c = await call('POST', '/clients', null, { name: this.name, priority: this.priority });
    this.key = c.apiKey;
    this.say(`registered as ${this.name} (priority ${this.priority})`);
    await this.sync();
  }

  say(text, outcome) {
    this.log.unshift({ text, outcome, at: new Date().toLocaleTimeString() });
    this.log.length = Math.min(this.log.length, 30);
    this.render();
  }

  /** Queue an operation; coalesce edits to a record that is already queued. */
  enqueue(op) {
    const pending = this.queue.find((q) => q.recordId === op.recordId && q.type !== 'delete');
    if (op.type === 'update' && pending) Object.assign(pending.data, op.data);
    else if (op.type === 'delete' && pending?.type === 'create') this.queue = this.queue.filter((q) => q !== pending);
    else this.queue.push({ operationId: `${this.name.replace(/\W/g, '')}-${uuid()}`, ...op });
    if (this.online) this.sync();
    else this.render();
  }

  create(title) {
    const id = uuid();
    const data = { title, status: 'open', priority: 1 };
    this.records.set(id, { id, version: 0, data: { ...data }, deleted: false });
    this.enqueue({ type: 'create', recordId: id, collection: 'tasks', data });
  }

  edit(id, field, raw) {
    const rec = this.records.get(id);
    const value = field === 'priority' ? Number(raw) : raw;
    if (rec.data[field] === value) return;
    rec.data[field] = value;
    this.enqueue({ type: 'update', recordId: id, baseVersion: rec.version, data: { [field]: value } });
  }

  remove(id) {
    const rec = this.records.get(id);
    rec.deleted = true;
    this.enqueue({ type: 'delete', recordId: id, baseVersion: rec.version });
  }

  async sync() {
    if (!this.key || this.syncing) return;
    this.syncing = true;
    try {
      if (this.queue.length) {
        const sent = this.queue;
        this.queue = [];
        const ops = sent.map(({ type, recordId, baseVersion, data, collection, operationId }) =>
          type === 'create' ? { operationId, type, recordId, collection, data } : { operationId, type, recordId, baseVersion, data });
        const { results } = await call('POST', '/sync/push', this.key, { operations: ops, strategy: $('#strategy').value });
        for (const r of results) {
          const extra = r.conflict ? ` (base v${r.conflict.baseVersion}, server v${r.conflict.serverVersion})` : '';
          this.say(`push ${r.outcome} -> v${r.version ?? '-'}${extra}${r.error ? ': ' + r.error.message : ''}`, r.outcome);
          if (r.record) this.records.set(r.record.id, r.record);
        }
      }
      // Unfiltered pull so the server advances this client's stored cursor; keep only tasks.
      let more = true;
      while (more) {
        const p = await call('GET', '/sync/pull?limit=200', this.key);
        const tasks = p.changes.filter((r) => r.collection === 'tasks');
        tasks.forEach((r) => this.records.set(r.id, r));
        if (tasks.length) this.say(`pulled ${tasks.length} change(s)`);
        more = p.hasMore;
      }
      refreshConflicts();
    } catch (e) {
      this.say(`sync failed: ${e.message}`, 'invalid');
    } finally {
      this.syncing = false;
      this.render();
    }
  }

  render() {
    const rows = [...this.records.values()].filter((r) => !r.deleted || r.version > 0)
      .map((r) => `
        <tr class="${r.deleted ? 'deleted' : ''}" data-id="${r.id}">
          ${FIELDS.map((f) => `<td><input data-f="${f}" value="${esc(r.data[f])}" ${r.deleted ? 'disabled' : ''} ${f === 'priority' ? 'type="number"' : ''}></td>`).join('')}
          <td>v${r.version}</td>
          <td>${r.deleted ? '' : '<button class="ghost" data-del>Delete</button>'}</td>
        </tr>`).join('');
    this.el.innerHTML = `
      <h2>${esc(this.name)} <span class="pill ${this.online ? 'on' : 'off'}">${this.online ? 'online' : 'offline'}</span>
        <span class="muted">priority ${this.priority}</span></h2>
      <div class="row">
        <button class="ghost" data-toggle>${this.online ? 'Go offline' : 'Go online'}</button>
        <button data-sync ${this.online ? '' : 'disabled'}>Sync now</button>
        <span class="muted">${this.queue.length} pending change(s)</span>
      </div>
      <form class="row" data-new><input name="title" placeholder="New task title" required><button>Add task</button></form>
      <table><thead><tr><th>title</th><th>status</th><th>priority</th><th>ver</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">No tasks yet</td></tr>'}</tbody></table>
      <div class="log">${this.log.map((l) => `<div><span class="muted">${l.at}</span> <span class="${l.outcome || ''}">${esc(l.text)}</span></div>`).join('')}</div>`;
    $('[data-toggle]', this.el).onclick = () => { this.online = !this.online; this.say(this.online ? 'back online' : 'went offline'); if (this.online) this.sync(); };
    $('[data-sync]', this.el).onclick = () => this.sync();
    $('[data-new]', this.el).onsubmit = (e) => { e.preventDefault(); this.create(e.target.title.value.trim()); };
    this.el.querySelectorAll('tr[data-id]').forEach((tr) => {
      tr.querySelectorAll('input').forEach((inp) => (inp.onchange = () => this.edit(tr.dataset.id, inp.dataset.f, inp.value)));
      const del = $('[data-del]', tr);
      if (del) del.onclick = () => this.remove(tr.dataset.id);
    });
  }
}

let devices = [];

async function refreshConflicts() {
  const key = devices[0]?.key;
  if (!key) return;
  const { items } = await call('GET', '/conflicts?limit=8', key);
  $('#conflicts').innerHTML = items.length ? items.map((c) => `
    <div style="margin-bottom:10px">
      <strong>${esc(c.clientName)}</strong> <span class="pill">${c.strategy}</span>
      <span class="muted">base v${c.baseVersion} -> server v${c.serverVersion} -> result ${c.resultVersion ? 'v' + c.resultVersion : 'nothing written'} | ${new Date(c.createdAt).toLocaleTimeString()}</span>
      <table><thead><tr><th>field</th><th>base</th><th>server</th><th>incoming</th><th>result</th><th>winner</th><th>reason</th></tr></thead><tbody>
      ${c.fieldDecisions.map((d) => `<tr><td>${esc(d.field)}</td><td>${esc(d.base)}</td>
        <td class="${d.winner === 'server' ? 'win' : ''}">${esc(d.server)}</td>
        <td class="${['incoming', 'merged'].includes(d.winner) ? 'win' : ''}">${esc(d.incoming)}</td>
        <td>${esc(d.result)}</td><td>${d.winner}</td><td class="muted">${esc(d.reason)}</td></tr>`).join('')}
      </tbody></table></div>`).join('') : 'No conflicts yet.';
}

async function start() {
  devices = [new Device(0, 'Laptop A', 10), new Device(1, 'Phone B', 1)];
  devices.forEach((d) => d.render());
  for (const d of devices) await d.register().catch((e) => d.say(`register failed: ${e.message}`, 'invalid'));
}

$('#reset').onclick = start;
$('#refresh-conflicts').onclick = refreshConflicts;
start();
