import { randomUUID } from 'crypto';
import { EntityManager, In } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { AppDataSource } from '../../config/data-source';
import {
  CHANGE_FEED_LOCK_KEY,
  CHANGE_SEQUENCE,
  OperationType,
  Outcome,
  Strategy,
} from '../../config/constants';
import { env } from '../../config/env';
import { Client } from '../../entities/client.entity';
import { Conflict, FieldDecision } from '../../entities/conflict.entity';
import { Operation } from '../../entities/operation.entity';
import { RecordVersion } from '../../entities/record-version.entity';
import { RecordData, SyncRecord } from '../../entities/record.entity';
import { resolveConflict } from '../conflict/resolve';
import { RecordDto, toRecordDto } from './record-dto';
import { OperationInput, PullQuery } from './sync.dto';

/** Conflict summary returned to the client (docs/API_CONTRACT.md, OperationResult). */
export interface ConflictInfo {
  conflictId: string;
  strategy: Strategy;
  baseVersion: number;
  serverVersion: number;
  fieldDecisions: FieldDecision[];
}

export interface OperationResult {
  operationId: string;
  outcome: Outcome;
  recordId: string | null;
  version: number | null;
  record: RecordDto | null;
  conflict: ConflictInfo | null;
  error: { code: string; message: string } | null;
  /** Only on `duplicate`: the outcome of the first submission. */
  originalOutcome?: Outcome;
}

export interface PushResult {
  results: OperationResult[];
  serverCursor: number;
}

export interface PullResult {
  changes: RecordDto[];
  nextCursor: number;
  hasMore: boolean;
  serverCursor: number;
}

/** Things to persist once the outcome of an operation is known. */
interface Decision {
  outcome: Exclude<Outcome, 'duplicate'>;
  record: SyncRecord | null;
  /** Set when this operation produced a new record version. */
  newVersionOpType?: OperationType;
  conflict?: Omit<Conflict, 'id' | 'operationRef' | 'createdAt'> & { id: string };
  error?: { code: string; message: string };
}

async function serverCursor(m: EntityManager = AppDataSource.manager): Promise<number> {
  const [row] = await m.query(`SELECT COALESCE(MAX(change_seq), 0) AS v FROM records`);
  return Number(row.v);
}

async function nextChangeSeq(m: EntityManager): Promise<number> {
  const [row] = await m.query(`SELECT nextval('${CHANGE_SEQUENCE}') AS v`);
  return Number(row.v);
}

async function lockRecord(m: EntityManager, id: string): Promise<SyncRecord | null> {
  return m
    .getRepository(SyncRecord)
    .createQueryBuilder('r')
    .setLock('pessimistic_write')
    .where('r.id = :id', { id })
    .getOne();
}

/** Stamps a record with the next global sequence value, bumps its version and saves it. */
async function commitChange(
  m: EntityManager,
  record: SyncRecord,
  clientId: string,
): Promise<SyncRecord> {
  record.changeSeq = await nextChangeSeq(m);
  record.updatedByClientId = clientId;
  return m.getRepository(SyncRecord).save(record);
}

const invalid = (code: string, message: string, record: SyncRecord | null = null): Decision => ({
  outcome: 'invalid',
  record,
  error: { code, message },
});

/**
 * The synchronization engine. Every operation runs in its own transaction:
 *
 *  1. Take a global advisory lock. This serialises all writes, so sequence
 *     numbers become visible in order and pull can never skip a change
 *     (docs/PLAN.md D4). It also makes duplicate detection race-free.
 *  2. Return the stored result if this (client, operationId) was seen before.
 *  3. Lock the record row and compare baseVersion with the current version.
 *  4. Fast-forward, or hand the stale change to the conflict engine.
 *  5. Write the record, its version snapshot, the operation (audit) and any
 *     conflict record - all or nothing.
 */
export const syncService = {
  async applyOperation(
    client: Client,
    op: OperationInput,
    batchStrategy?: Strategy,
  ): Promise<OperationResult> {
    const strategy: Strategy = op.strategy ?? batchStrategy ?? env.DEFAULT_STRATEGY;

    return AppDataSource.transaction(async (m) => {
      await m.query('SELECT pg_advisory_xact_lock($1)', [CHANGE_FEED_LOCK_KEY]);

      const prior = await m
        .getRepository(Operation)
        .findOne({ where: { clientId: client.id, operationId: op.operationId } });
      if (prior) {
        const original = prior.response as unknown as OperationResult;
        return { ...original, outcome: 'duplicate', originalOutcome: original.outcome };
      }

      const recordId = op.type === 'create' ? (op.recordId ?? randomUUID()) : op.recordId;
      const current = await lockRecord(m, recordId);
      const decision = await decide(m, client, op, strategy, recordId, current);
      return persist(m, client, op, strategy, recordId, decision);
    });
  },

  async push(client: Client, operations: OperationInput[], strategy?: Strategy): Promise<PushResult> {
    const results: OperationResult[] = [];
    // In array order: a later operation on the same record sees the earlier one's result.
    for (const op of operations) {
      results.push(await this.applyOperation(client, op, strategy));
    }
    await AppDataSource.getRepository(Client).update(client.id, { lastPushAt: new Date() });
    return { results, serverCursor: await serverCursor() };
  },

  async pull(client: Client, query: PullQuery): Promise<PullResult> {
    const fresh = await AppDataSource.getRepository(Client).findOneByOrFail({ id: client.id });
    const since = query.since ?? fresh.lastPullCursor;

    const qb = AppDataSource.getRepository(SyncRecord)
      .createQueryBuilder('r')
      .where('r.change_seq > :since', { since })
      .orderBy('r.change_seq', 'ASC')
      .limit(query.limit + 1);
    if (query.collection) qb.andWhere('r.collection = :collection', { collection: query.collection });

    const rows = await qb.getMany();
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = items.length > 0 ? items[items.length - 1].changeSeq : since;

    // A collection-filtered pull has not seen other collections, so it must
    // not move the client's overall sync point.
    if (query.collection) {
      await AppDataSource.query(`UPDATE clients SET last_pull_at = now() WHERE id = $1`, [client.id]);
    } else {
      await AppDataSource.query(
        `UPDATE clients
            SET last_pull_cursor = GREATEST(last_pull_cursor, $2), last_pull_at = now()
          WHERE id = $1`,
        [client.id, nextCursor],
      );
    }

    return { changes: items.map(toRecordDto), nextCursor, hasMore, serverCursor: await serverCursor() };
  },
};

/** Works out what should happen to one operation. Writes the record row if needed. */
async function decide(
  m: EntityManager,
  client: Client,
  op: OperationInput,
  strategy: Strategy,
  recordId: string,
  current: SyncRecord | null,
): Promise<Decision> {
  const repo = m.getRepository(SyncRecord);

  if (op.type === 'create') {
    if (!current) {
      const created = repo.create({
        id: recordId,
        collection: op.collection,
        data: op.data,
        version: 1,
        deleted: false,
        createdByClientId: client.id,
      });
      return { outcome: 'applied', record: await commitChange(m, created, client.id), newVersionOpType: 'create' };
    }
    if (current.collection !== op.collection) {
      return invalid('COLLECTION_MISMATCH', `Record ${recordId} belongs to collection "${current.collection}"`, current);
    }
    // Create on an existing id = an update based on version 0 (docs/PLAN.md D8).
    return conflictPath(m, client, op, strategy, current, 0);
  }

  if (!current) return invalid('NOT_FOUND', `Record ${recordId} does not exist`);
  if (op.baseVersion > current.version) {
    return invalid('VERSION_AHEAD', `baseVersion ${op.baseVersion} is newer than server version ${current.version}`, current);
  }
  if (op.baseVersion < current.version) {
    return conflictPath(m, client, op, strategy, current, op.baseVersion);
  }

  // Fast-forward: the client saw the latest version.
  if (op.type === 'update') {
    if (current.deleted) return invalid('RECORD_DELETED', `Record ${recordId} is deleted`, current);
    current.data = { ...current.data, ...op.data };
    current.version += 1;
    return { outcome: 'applied', record: await commitChange(m, current, client.id), newVersionOpType: 'update' };
  }

  // Delete. Deleting an already-deleted record is an idempotent no-op.
  if (current.deleted) return { outcome: 'applied', record: current };
  current.deleted = true;
  current.version += 1;
  return { outcome: 'applied', record: await commitChange(m, current, client.id), newVersionOpType: 'delete' };
}

/** Stale baseVersion: ask the conflict engine and apply its decision. */
async function conflictPath(
  m: EntityManager,
  client: Client,
  op: OperationInput,
  strategy: Strategy,
  current: SyncRecord,
  baseVersion: number,
): Promise<Decision> {
  const base =
    baseVersion > 0
      ? await m.getRepository(RecordVersion).findOne({ where: { recordId: current.id, version: baseVersion } })
      : null;

  const priorities = await serverSidePriorities(m, current, baseVersion, base?.data ?? null);
  const incoming: RecordData | null = op.type === 'delete' ? null : op.data;
  const serverVersion = current.version;
  const serverData = { ...current.data };

  const resolution = resolveConflict({
    strategy,
    opType: op.type,
    base: base?.data ?? null,
    server: serverData,
    serverDeleted: current.deleted,
    incoming,
    incomingPriority: client.priority,
    serverFieldPriority: priorities.byField,
    serverDefaultPriority: priorities.lastWriter,
  });

  let record = current;
  let newVersionOpType: OperationType | undefined;
  if (resolution.action === 'write') {
    current.data = resolution.result;
    current.deleted = resolution.deleted;
    current.version += 1;
    record = await commitChange(m, current, client.id);
    newVersionOpType = op.type;
  }

  return {
    outcome: resolution.outcome,
    record,
    newVersionOpType,
    conflict: {
      id: randomUUID(),
      recordId: current.id,
      clientId: client.id,
      strategy,
      baseVersion,
      serverVersion,
      // reject: nothing written. write/noop: the record now holds the resolved state.
      resultVersion: resolution.action === 'reject' ? null : record.version,
      baseData: base?.data ?? null,
      serverData,
      incomingData: incoming,
      resultData: resolution.action === 'reject' ? null : record.data,
      fieldDecisions: resolution.fieldDecisions,
    },
  };
}

/**
 * For FIELD_PRIORITY: which client last changed each field after the base
 * version, and its priority. Walks the version history from base to current,
 * so a field keeps the priority of whoever actually wrote it, not just the
 * record's latest writer.
 */
async function serverSidePriorities(
  m: EntityManager,
  current: SyncRecord,
  baseVersion: number,
  baseData: RecordData | null,
): Promise<{ byField: Record<string, number>; lastWriter: number }> {
  const versions = await m
    .getRepository(RecordVersion)
    .createQueryBuilder('v')
    .where('v.record_id = :id AND v.version > :base', { id: current.id, base: baseVersion })
    .orderBy('v.version', 'ASC')
    .getMany();

  const writerOf: Record<string, string | null> = {};
  let previous: RecordData = baseData ?? {};
  for (const v of versions) {
    for (const field of new Set([...Object.keys(previous), ...Object.keys(v.data)])) {
      if (previous[field] !== v.data[field]) writerOf[field] = v.clientId;
    }
    previous = v.data;
  }

  const ids = [...new Set([...Object.values(writerOf), current.updatedByClientId].filter((x): x is string => !!x))];
  const clients = ids.length ? await m.getRepository(Client).findBy({ id: In(ids) }) : [];
  const priorityOf = (id: string | null | undefined) => clients.find((c) => c.id === id)?.priority ?? 0;

  const byField: Record<string, number> = {};
  for (const [field, id] of Object.entries(writerOf)) byField[field] = priorityOf(id);
  return { byField, lastWriter: priorityOf(current.updatedByClientId) };
}

/** Writes the audit rows for a decided operation and builds the client response. */
async function persist(
  m: EntityManager,
  client: Client,
  op: OperationInput,
  strategy: Strategy,
  recordId: string,
  d: Decision,
): Promise<OperationResult> {
  const operationRowId = randomUUID();
  const result: OperationResult = {
    operationId: op.operationId,
    outcome: d.outcome,
    recordId,
    version: d.record?.version ?? null,
    record: d.record ? toRecordDto(d.record) : null,
    conflict: d.conflict
      ? {
          conflictId: d.conflict.id,
          strategy,
          baseVersion: d.conflict.baseVersion,
          serverVersion: d.conflict.serverVersion,
          fieldDecisions: d.conflict.fieldDecisions,
        }
      : null,
    error: d.error ?? null,
  };
  if (d.outcome === 'invalid') {
    result.version = null;
    result.record = null;
  }

  await m.getRepository(Operation).insert({
    id: operationRowId,
    clientId: client.id,
    operationId: op.operationId,
    recordId,
    opType: op.type,
    baseVersion: op.type === 'create' ? (op.baseVersion ?? 0) : op.baseVersion,
    payload: op.type === 'delete' ? null : op.data,
    strategy,
    outcome: d.outcome,
    resultVersion: d.newVersionOpType && d.record ? d.record.version : null,
    response: result as unknown as Record<string, unknown>,
  } as QueryDeepPartialEntity<Operation>);

  if (d.newVersionOpType && d.record) {
    await m.getRepository(RecordVersion).insert({
      recordId: d.record.id,
      version: d.record.version,
      data: d.record.data,
      deleted: d.record.deleted,
      opType: d.newVersionOpType,
      clientId: client.id,
      operationRef: operationRowId,
      changeSeq: d.record.changeSeq,
    } as QueryDeepPartialEntity<RecordVersion>);
  }

  if (d.conflict) {
    await m.getRepository(Conflict).insert({ ...d.conflict, operationRef: operationRowId } as QueryDeepPartialEntity<Conflict>);
  }

  return result;
}
