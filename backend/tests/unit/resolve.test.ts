import { ConflictInput, DELETED_FIELD, resolveConflict } from '../../src/modules/conflict/resolve';

/** Task record used throughout docs/CONFLICT_RESOLUTION.md. */
const base = { title: 'Buy milk', status: 'open', priority: 2, assignee: null };

function input(overrides: Partial<ConflictInput>): ConflictInput {
  return {
    strategy: 'FIELD_MERGE_LWW',
    opType: 'update',
    base,
    server: base,
    serverDeleted: false,
    incoming: {},
    incomingPriority: 0,
    serverFieldPriority: {},
    serverDefaultPriority: 0,
    ...overrides,
  };
}

const decision = (res: ReturnType<typeof resolveConflict>, field: string) =>
  res.fieldDecisions.find((d) => d.field === field)!;

describe('FIELD_MERGE_LWW', () => {
  it('merges changes to different fields cleanly', () => {
    const res = resolveConflict(
      input({ server: { ...base, title: 'Buy bread' }, incoming: { priority: 5 } }),
    );
    expect(res).toMatchObject({ action: 'write', outcome: 'merged', deleted: false });
    expect(res.result).toEqual({ ...base, title: 'Buy bread', priority: 5 });
    expect(decision(res, 'priority')).toMatchObject({ winner: 'merged', base: 2, server: 2, incoming: 5, result: 5 });
  });

  it('lets the later arrival win when both changed the same field', () => {
    const res = resolveConflict(
      input({ server: { ...base, title: 'Buy bread' }, incoming: { title: 'Buy oat milk' } }),
    );
    expect(res).toMatchObject({ action: 'write', outcome: 'conflict_resolved' });
    expect(res.result.title).toBe('Buy oat milk');
    expect(decision(res, 'title')).toMatchObject({
      base: 'Buy milk',
      server: 'Buy bread',
      incoming: 'Buy oat milk',
      result: 'Buy oat milk',
      winner: 'incoming',
    });
  });

  it('handles the demo case: one field collides, another merges', () => {
    const res = resolveConflict(
      input({ server: { ...base, title: 'Buy bread' }, incoming: { title: 'Buy oat milk', priority: 5 } }),
    );
    expect(res.outcome).toBe('conflict_resolved');
    expect(res.result).toEqual({ ...base, title: 'Buy oat milk', priority: 5 });
    expect(decision(res, 'title').winner).toBe('incoming');
    expect(decision(res, 'priority').winner).toBe('merged');
  });

  it('treats both sides setting the same value as no conflict and writes nothing', () => {
    const res = resolveConflict(
      input({ server: { ...base, status: 'done' }, incoming: { status: 'done' } }),
    );
    expect(res).toMatchObject({ action: 'noop', outcome: 'merged' });
    expect(decision(res, 'status')).toMatchObject({ winner: 'same', result: 'done' });
  });

  it('keeps fields only the server changed', () => {
    const res = resolveConflict(
      input({ server: { ...base, assignee: 'Ali' }, incoming: { status: 'done' } }),
    );
    expect(res.result).toEqual({ ...base, assignee: 'Ali', status: 'done' });
  });

  it('distinguishes null from a missing field', () => {
    const res = resolveConflict(
      input({ base: { title: 'a' }, server: { title: 'a', note: null }, incoming: { note: 'hello' } }),
    );
    // Server added note:null after the base, incoming set note too: a real collision.
    expect(decision(res, 'note')).toMatchObject({ winner: 'incoming', server: null, base: null });
    expect(res.outcome).toBe('conflict_resolved');
  });

  it('does not let a resent old value overwrite a newer server value', () => {
    // Client sends the whole record but only edited priority; title still holds the base value.
    const res = resolveConflict(
      input({ server: { ...base, title: 'Buy bread' }, incoming: { ...base, priority: 5 } }),
    );
    expect(res.result).toEqual({ ...base, title: 'Buy bread', priority: 5 });
    expect(decision(res, 'title')).toMatchObject({ winner: 'server', result: 'Buy bread' });
    expect(res.outcome).toBe('merged');
  });

  it('adds new fields from the incoming side', () => {
    const res = resolveConflict(input({ server: { ...base, title: 'x' }, incoming: { due: '2026-12-31' } }));
    expect(res.result.due).toBe('2026-12-31');
    expect(decision(res, 'due').winner).toBe('merged');
  });

  it('is deterministic', () => {
    const i = input({ server: { ...base, title: 'b' }, incoming: { title: 'c', priority: 9 } });
    expect(resolveConflict(i)).toEqual(resolveConflict(i));
  });
});

describe('create on an existing id (no base)', () => {
  it('collides on fields the server has, merges fields it does not', () => {
    const res = resolveConflict(
      input({ opType: 'create', base: null, server: { title: 'server' }, incoming: { title: 'client', tag: 'x' } }),
    );
    expect(decision(res, 'title').winner).toBe('incoming');
    expect(decision(res, 'tag').winner).toBe('merged');
    expect(res.outcome).toBe('conflict_resolved');
  });
});

describe('FIELD_PRIORITY', () => {
  const collision = { server: { ...base, status: 'blocked' }, incoming: { status: 'done' } };

  it('higher incoming priority wins', () => {
    const res = resolveConflict(
      input({ ...collision, strategy: 'FIELD_PRIORITY', incomingPriority: 10, serverFieldPriority: { status: 1 } }),
    );
    expect(res.result.status).toBe('done');
    expect(decision(res, 'status')).toMatchObject({ winner: 'incoming' });
  });

  it('higher server-side priority wins, even though incoming arrived later', () => {
    const res = resolveConflict(
      input({ ...collision, strategy: 'FIELD_PRIORITY', incomingPriority: 1, serverFieldPriority: { status: 10 } }),
    );
    expect(res).toMatchObject({ action: 'noop', outcome: 'conflict_resolved' });
    expect(res.result.status).toBe('blocked');
    expect(decision(res, 'status').winner).toBe('server');
  });

  it('uses the priority of whoever wrote that field, not the default', () => {
    const res = resolveConflict(
      input({
        ...collision,
        strategy: 'FIELD_PRIORITY',
        incomingPriority: 5,
        serverFieldPriority: { status: 9 },
        serverDefaultPriority: 0,
      }),
    );
    expect(decision(res, 'status').winner).toBe('server');
  });

  it('falls back to later-arrival on equal priority', () => {
    const res = resolveConflict(
      input({ ...collision, strategy: 'FIELD_PRIORITY', incomingPriority: 3, serverFieldPriority: { status: 3 } }),
    );
    expect(decision(res, 'status')).toMatchObject({ winner: 'incoming' });
    expect(decision(res, 'status').reason).toMatch(/equal priority/);
  });

  it('still merges non-colliding fields regardless of priority', () => {
    const res = resolveConflict(
      input({
        strategy: 'FIELD_PRIORITY',
        server: { ...base, status: 'blocked' },
        incoming: { status: 'done', priority: 7 },
        incomingPriority: 0,
        serverFieldPriority: { status: 10 },
      }),
    );
    expect(res.result).toEqual({ ...base, status: 'blocked', priority: 7 });
    expect(res.action).toBe('write');
  });
});

describe('REJECT', () => {
  it('writes nothing and reports every field', () => {
    const res = resolveConflict(
      input({ strategy: 'REJECT', server: { ...base, title: 'b' }, incoming: { title: 'c', priority: 2 } }),
    );
    expect(res).toMatchObject({ action: 'reject', outcome: 'rejected' });
    expect(res.result).toEqual({ ...base, title: 'b' });
    expect(decision(res, 'title').winner).toBe('server');
    expect(decision(res, 'priority').winner).toBe('same');
  });

  it('rejects a stale delete', () => {
    const res = resolveConflict(input({ strategy: 'REJECT', opType: 'delete', incoming: null }));
    expect(res).toMatchObject({ action: 'reject', deleted: false });
    expect(decision(res, DELETED_FIELD).winner).toBe('server');
  });
});

describe('deletes', () => {
  it('stale delete vs concurrent update: delete wins', () => {
    const res = resolveConflict(
      input({ opType: 'delete', server: { ...base, title: 'edited' }, incoming: null }),
    );
    expect(res).toMatchObject({ action: 'write', deleted: true, outcome: 'conflict_resolved' });
    expect(res.result).toEqual({ ...base, title: 'edited' });
    expect(decision(res, DELETED_FIELD).winner).toBe('incoming');
  });

  it('delete vs delete: idempotent, nothing written', () => {
    const res = resolveConflict(input({ opType: 'delete', serverDeleted: true, incoming: null }));
    expect(res).toMatchObject({ action: 'noop', deleted: true, outcome: 'merged' });
  });

  it('stale update vs concurrent delete: delete wins, edit is kept in the decisions', () => {
    const res = resolveConflict(input({ serverDeleted: true, incoming: { title: 'too late' } }));
    expect(res).toMatchObject({ action: 'noop', deleted: true, outcome: 'conflict_resolved' });
    expect(decision(res, 'title')).toMatchObject({ incoming: 'too late', winner: 'server' });
  });

  it('delete wins under FIELD_PRIORITY too', () => {
    const res = resolveConflict(
      input({ strategy: 'FIELD_PRIORITY', serverDeleted: true, incoming: { title: 'x' }, incomingPriority: 99 }),
    );
    expect(res.deleted).toBe(true);
  });
});
