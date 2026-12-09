import { OperationType, Strategy } from '../../config/constants';
import type { FieldDecision } from '../../entities/conflict.entity';
import type { RecordData } from '../../entities/record.entity';

/**
 * Conflict-resolution engine: PURE functions, no database access, so every
 * rule can be unit-tested directly. The sync service calls `resolveConflict`
 * whenever an operation's baseVersion is older than the record's version.
 *
 * PHASE 2 STATE: only the REJECT behaviour is implemented. FIELD_MERGE_LWW and
 * FIELD_PRIORITY are accepted as inputs but currently resolve like REJECT,
 * with a reason saying so. Phase 3 replaces this body with the three-way merge
 * described in docs/PLAN.md decision D6.
 */

export interface ConflictInput {
  strategy: Strategy;
  opType: OperationType;
  /** Record state the client based its change on; null if unknown (create on existing id). */
  base: RecordData | null;
  /** Current server state. */
  server: RecordData;
  serverDeleted: boolean;
  /** Fields the client wants to set (update/create). Null for delete. */
  incoming: RecordData | null;
  /** Client priorities for FIELD_PRIORITY. */
  incomingPriority: number;
  serverPriority: number;
}

export interface ConflictResolution {
  /** 'write' = store `result` as a new version; 'reject' = change nothing. */
  action: 'write' | 'reject';
  /** Resulting data when action is 'write'. */
  result: RecordData | null;
  /** True when the resolution deletes the record. */
  deleted: boolean;
  /** merged = no field collided; conflict_resolved = strategy decided a collision; rejected = nothing written. */
  outcome: 'merged' | 'conflict_resolved' | 'rejected';
  fieldDecisions: FieldDecision[];
}

const valueOrNull = (data: RecordData | null, field: string) =>
  data && Object.prototype.hasOwnProperty.call(data, field) ? data[field] : null;

export function resolveConflict(input: ConflictInput): ConflictResolution {
  const note =
    input.strategy === 'REJECT'
      ? 'REJECT strategy: stale change not applied'
      : `${input.strategy} not implemented yet (Phase 3); handled as REJECT`;

  const fields = input.incoming ? Object.keys(input.incoming) : [];
  const fieldDecisions: FieldDecision[] = fields.map((field) => {
    const server = valueOrNull(input.server, field);
    const incoming = input.incoming![field];
    return {
      field,
      base: valueOrNull(input.base, field),
      server,
      incoming,
      result: server,
      winner: server === incoming ? 'same' : 'server',
      reason: note,
    };
  });

  return { action: 'reject', result: null, deleted: input.serverDeleted, outcome: 'rejected', fieldDecisions };
}
