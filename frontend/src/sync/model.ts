// Pure client-side sync model for one simulated device. No React, no network.
//
// A device keeps two things:
//  - `records`: the last server state it knows for each task (from pull or push results).
//  - `queue`:   operations made locally that the server has not confirmed yet.
// What the user sees is `records` with the queue applied on top (see viewTasks).

import type { Operation, OperationResult, OperationType, RecordData, SyncRecord } from "../api/types";

export const COLLECTION = "tasks";

export const STATUSES = ["open", "done", "blocked"] as const;
export type TaskStatus = (typeof STATUSES)[number];

export interface TaskData {
  title: string;
  status: TaskStatus;
  priority: number;
  assignee: string;
}

export const TASK_FIELDS: (keyof TaskData)[] = ["title", "status", "priority", "assignee"];

/** Last known server state of one record. */
export interface BaseRecord {
  id: string;
  version: number;
  data: RecordData;
  deleted: boolean;
  createdAt: string;
}

export interface PendingOp {
  op: Operation;
  /** True once the op was included in a push attempt whose answer we never got. */
  sent: boolean;
}

export interface TaskView {
  id: string;
  data: RecordData;
  /** Server version this device last saw. 0 for a task that only exists locally. */
  version: number;
  deleted: boolean;
  /** Type of the newest unconfirmed local change, if any. */
  pending: OperationType | null;
  createdAt: string;
}

export const newOperationId = (): string => crypto.randomUUID();

function lastUnsentIndex(queue: PendingOp[], recordId: string): number {
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].op.recordId === recordId) return queue[i].sent ? -1 : i;
  }
  return -1;
}

/**
 * baseVersion for a new op on `recordId`. For a task whose create was sent but never
 * confirmed, the create is retried first in the same batch, so version 1 is correct.
 */
function baseVersionFor(records: Record<string, BaseRecord>, recordId: string): number {
  return records[recordId]?.version ?? 1;
}

export function enqueueCreate(queue: PendingOp[], recordId: string, data: TaskData): PendingOp[] {
  const op: Operation = { operationId: newOperationId(), type: "create", recordId, collection: COLLECTION, data: { ...data } };
  return [...queue, { op, sent: false }];
}

/**
 * Queues an update with only the changed fields. Unsent ops for the same record are merged
 * into one, so a device never sends two ops from the same base version (which would make it
 * conflict with itself).
 */
export function enqueueUpdate(
  queue: PendingOp[],
  records: Record<string, BaseRecord>,
  recordId: string,
  patch: RecordData,
): PendingOp[] {
  if (Object.keys(patch).length === 0) return queue;
  const i = lastUnsentIndex(queue, recordId);
  if (i >= 0) {
    const existing = queue[i].op;
    if (existing.type === "delete") return queue;
    const merged: Operation = { ...existing, operationId: newOperationId(), data: { ...existing.data, ...patch } };
    return queue.map((p, k) => (k === i ? { op: merged, sent: false } : p));
  }
  const op: Operation = {
    operationId: newOperationId(),
    type: "update",
    recordId,
    baseVersion: baseVersionFor(records, recordId),
    data: { ...patch },
  };
  return [...queue, { op, sent: false }];
}

export function enqueueDelete(queue: PendingOp[], records: Record<string, BaseRecord>, recordId: string): PendingOp[] {
  const i = lastUnsentIndex(queue, recordId);
  if (i >= 0) {
    const existing = queue[i].op;
    if (existing.type === "delete") return queue;
    // A create that never left the device: drop it, the server never needs to know.
    if (existing.type === "create") return queue.filter((_, k) => k !== i);
    // An unsent update: replace it with a delete from the same base.
    const del: Operation = { operationId: newOperationId(), type: "delete", recordId, baseVersion: existing.baseVersion };
    return queue.map((p, k) => (k === i ? { op: del, sent: false } : p));
  }
  const op: Operation = { operationId: newOperationId(), type: "delete", recordId, baseVersion: baseVersionFor(records, recordId) };
  return [...queue, { op, sent: false }];
}

/** Stores a server record if it is a task and not older than what we have. */
export function upsertServerRecord(records: Record<string, BaseRecord>, rec: SyncRecord): Record<string, BaseRecord> {
  if (rec.collection !== COLLECTION) return records;
  const known = records[rec.id];
  if (known && known.version > rec.version) return records;
  return {
    ...records,
    [rec.id]: { id: rec.id, version: rec.version, data: rec.data, deleted: rec.deleted, createdAt: rec.createdAt },
  };
}

export function applyServerRecords(records: Record<string, BaseRecord>, recs: SyncRecord[]): Record<string, BaseRecord> {
  return recs.reduce(upsertServerRecord, records);
}

export function applyPushResults(records: Record<string, BaseRecord>, results: OperationResult[]): Record<string, BaseRecord> {
  return applyServerRecords(
    records,
    results.flatMap((r) => (r.record ? [r.record] : [])),
  );
}

/** The device's local copy: server state with unconfirmed local changes applied. */
export function viewTasks(records: Record<string, BaseRecord>, queue: PendingOp[]): TaskView[] {
  const views = new Map<string, TaskView>();
  for (const r of Object.values(records)) {
    views.set(r.id, { id: r.id, data: r.data, version: r.version, deleted: r.deleted, pending: null, createdAt: r.createdAt });
  }
  for (const { op } of queue) {
    const current = views.get(op.recordId);
    if (op.type === "create") {
      views.set(op.recordId, {
        id: op.recordId,
        data: current ? { ...current.data, ...op.data } : op.data,
        version: current?.version ?? 0,
        deleted: false,
        pending: current ? (current.pending ?? "update") : "create",
        createdAt: current?.createdAt ?? new Date().toISOString(),
      });
    } else if (current) {
      views.set(op.recordId, {
        ...current,
        data: op.type === "update" ? { ...current.data, ...op.data } : current.data,
        deleted: op.type === "delete" ? true : current.deleted,
        pending: current.pending === "create" ? "create" : op.type,
      });
    }
  }
  return [...views.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Fields of `next` that differ from `current`. */
export function changedFields(current: RecordData, next: RecordData): RecordData {
  const patch: RecordData = {};
  for (const [key, value] of Object.entries(next)) {
    if (current[key] !== value) patch[key] = value;
  }
  return patch;
}

/** Reads a task's fields with safe defaults (server records may carry any flat data). */
export function asTask(data: RecordData): TaskData {
  const status = STATUSES.includes(data.status as TaskStatus) ? (data.status as TaskStatus) : "open";
  return {
    title: typeof data.title === "string" ? data.title : String(data.title ?? ""),
    status,
    priority: typeof data.priority === "number" ? data.priority : Number(data.priority ?? 0) || 0,
    assignee: typeof data.assignee === "string" ? data.assignee : String(data.assignee ?? ""),
  };
}
