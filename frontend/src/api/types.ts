// Types for the SyncGuard API. Source of truth: docs/API_CONTRACT.md (v1.2).

export type Strategy = "FIELD_MERGE_LWW" | "FIELD_PRIORITY" | "REJECT";

export type FieldValue = string | number | boolean | null;
export type RecordData = Record<string, FieldValue>;

/** Record as returned by the server (contract section 1.3). */
export interface SyncRecord {
  id: string;
  collection: string;
  data: RecordData;
  version: number;
  deleted: boolean;
  changeSeq: number;
  createdByClientId: string | null;
  updatedByClientId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type OperationType = "create" | "update" | "delete";

interface OperationBase {
  /** 8-64 chars, unique per client. Makes retries idempotent. */
  operationId: string;
  strategy?: Strategy;
}

export interface CreateOperation extends OperationBase {
  type: "create";
  recordId: string;
  collection: string;
  data: RecordData;
}

export interface UpdateOperation extends OperationBase {
  type: "update";
  recordId: string;
  baseVersion: number;
  /** Patch: only the fields this client changed. */
  data: RecordData;
}

export interface DeleteOperation extends OperationBase {
  type: "delete";
  recordId: string;
  baseVersion: number;
}

export type Operation = CreateOperation | UpdateOperation | DeleteOperation;

export type Outcome = "applied" | "merged" | "conflict_resolved" | "rejected" | "duplicate" | "invalid";

export type Winner = "incoming" | "server" | "merged" | "same";

export interface FieldDecision {
  /** A data field, or the pseudo-field "_deleted" for delete decisions. */
  field: string;
  base: FieldValue;
  server: FieldValue;
  incoming: FieldValue;
  result: FieldValue;
  winner: Winner;
  reason: string;
}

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
  recordId: string;
  version: number | null;
  record: SyncRecord | null;
  conflict: ConflictInfo | null;
  error: { code: string; message: string } | null;
  /** Only on `duplicate`: the outcome of the first submission. */
  originalOutcome?: Outcome;
}

export interface PushResponse {
  results: OperationResult[];
  serverCursor: number;
}

export interface PullResponse {
  changes: SyncRecord[];
  nextCursor: number;
  hasMore: boolean;
  serverCursor: number;
}

export interface RegisteredClient {
  clientId: string;
  name: string;
  priority: number;
  /** Shown only once by the server. Kept in browser storage only. */
  apiKey: string;
  createdAt: string;
}

export interface ClientSyncState {
  clientId: string;
  name: string;
  priority: number;
  lastPullCursor: number;
  lastPullAt: string | null;
  lastPushAt: string | null;
  serverCursor: number;
  changesBehind: number;
}

export interface ConflictItem {
  id: string;
  recordId: string;
  clientId: string;
  clientName: string;
  operationId: string;
  strategy: Strategy;
  baseVersion: number;
  serverVersion: number;
  /** Null when nothing was written (REJECT). */
  resultVersion: number | null;
  baseData: RecordData | null;
  serverData: RecordData | null;
  incomingData: RecordData | null;
  resultData: RecordData | null;
  fieldDecisions: FieldDecision[];
  createdAt: string;
}

export interface AuditItem {
  id: string;
  clientId: string;
  clientName: string;
  operationId: string;
  recordId: string | null;
  type: OperationType;
  baseVersion: number | null;
  resultVersion: number | null;
  strategy: Strategy | null;
  outcome: Outcome;
  conflictId: string | null;
  payload: RecordData | null;
  createdAt: string;
}

export interface HistoryVersion {
  version: number;
  data: RecordData;
  deleted: boolean;
  opType: OperationType;
  clientId: string | null;
  operationId: string | null;
  changeSeq: number;
  createdAt: string;
}

export interface RecordHistory {
  recordId: string;
  versions: HistoryVersion[];
}

export interface Health {
  status: "ok" | "degraded";
  db: "ok" | "down";
  time: string;
}
