import { OperationType, Strategy } from '../../config/constants';
import type { FieldDecision } from '../../entities/conflict.entity';
import type { RecordData } from '../../entities/record.entity';

/**
 * Conflict-resolution engine. PURE: no database, no clock, no randomness, so
 * identical inputs always give identical results and every rule is unit-tested
 * directly (tests/unit/resolve.test.ts). Called by the sync service whenever an
 * operation's baseVersion is older than the record's current version.
 *
 * Rules (docs/CONFLICT_RESOLUTION.md):
 *
 *  Three-way merge per field, comparing base -> server and base -> incoming:
 *   - both sides hold the same value          -> "same", nothing to decide
 *   - only the incoming side changed it       -> "merged", take incoming
 *   - both sides changed it differently       -> COLLISION, strategy decides
 *  Fields only the server changed are kept automatically.
 *
 *  Collision winner:
 *   - FIELD_MERGE_LWW: the incoming change arrived later at the server, so it
 *     wins. Server arrival order is used, never device clocks.
 *   - FIELD_PRIORITY: the higher priority wins (incoming client vs the client
 *     that last changed that field). Equal priority falls back to LWW.
 *   - REJECT: nothing is written; the client must pull and retry.
 *
 *  Deletes (FIELD_MERGE_LWW and FIELD_PRIORITY): delete wins over a concurrent
 *  update, in either order. The losing edit is kept in the conflict record.
 */

export interface ConflictInput {
  strategy: Strategy;
  opType: OperationType;
  /** Record data the client based its change on; null when unknown (create on an existing id). */
  base: RecordData | null;
  /** Current server data. */
  server: RecordData;
  serverDeleted: boolean;
  /** Fields the client wants to set. Null for delete. */
  incoming: RecordData | null;
  /** Priority of the submitting client (FIELD_PRIORITY). */
  incomingPriority: number;
  /** Priority of the client that last changed each field after the base version (FIELD_PRIORITY). */
  serverFieldPriority: Record<string, number>;
  /** Used for fields missing from serverFieldPriority. */
  serverDefaultPriority: number;
}

export interface ConflictResolution {
  /** write: store `result` as a new version; noop: record already correct; reject: change nothing. */
  action: 'write' | 'noop' | 'reject';
  result: RecordData;
  deleted: boolean;
  /** merged: no field collided; conflict_resolved: a collision or delete was decided; rejected: REJECT. */
  outcome: 'merged' | 'conflict_resolved' | 'rejected';
  fieldDecisions: FieldDecision[];
}

/** Pseudo-field used to report delete decisions alongside field decisions. */
export const DELETED_FIELD = '_deleted';

const has = (data: RecordData | null, field: string) =>
  data !== null && Object.prototype.hasOwnProperty.call(data, field);
const get = (data: RecordData | null, field: string) => (has(data, field) ? data![field] : null);
/** Field values are scalars only (validated), so strict equality is exact. Absent != null. */
const sameValue = (a: RecordData | null, b: RecordData | null, field: string) =>
  has(a, field) === has(b, field) && get(a, field) === get(b, field);

function rejectAll(input: ConflictInput): ConflictResolution {
  const fields = input.incoming ? Object.keys(input.incoming) : [];
  const fieldDecisions: FieldDecision[] = fields.map((field) => ({
    field,
    base: get(input.base, field),
    server: get(input.server, field),
    incoming: input.incoming![field],
    result: get(input.server, field),
    winner: sameValue(input.server, input.incoming, field) ? 'same' : 'server',
    reason: 'REJECT strategy: stale change not applied',
  }));
  if (input.opType === 'delete') {
    fieldDecisions.push({
      field: DELETED_FIELD,
      base: false,
      server: input.serverDeleted,
      incoming: true,
      result: input.serverDeleted,
      winner: input.serverDeleted ? 'same' : 'server',
      reason: 'REJECT strategy: stale delete not applied',
    });
  }
  return { action: 'reject', result: input.server, deleted: input.serverDeleted, outcome: 'rejected', fieldDecisions };
}

function resolveDelete(input: ConflictInput): ConflictResolution {
  if (input.serverDeleted) {
    // Someone already deleted it: deleting again changes nothing.
    return {
      action: 'noop',
      result: input.server,
      deleted: true,
      outcome: 'merged',
      fieldDecisions: [
        { field: DELETED_FIELD, base: false, server: true, incoming: true, result: true, winner: 'same', reason: 'already deleted' },
      ],
    };
  }
  return {
    action: 'write',
    result: input.server,
    deleted: true,
    outcome: 'conflict_resolved',
    fieldDecisions: [
      {
        field: DELETED_FIELD,
        base: false,
        server: false,
        incoming: true,
        result: true,
        winner: 'incoming',
        reason: 'delete wins over a concurrent update; the updated data stays in the tombstone and history',
      },
    ],
  };
}

function resolveUpdateOnDeleted(input: ConflictInput): ConflictResolution {
  const incoming = input.incoming ?? {};
  const fieldDecisions: FieldDecision[] = Object.keys(incoming).map((field) => ({
    field,
    base: get(input.base, field),
    server: get(input.server, field),
    incoming: incoming[field],
    result: get(input.server, field),
    winner: 'server',
    reason: 'record was deleted concurrently; delete wins, this edit is kept in the conflict record',
  }));
  fieldDecisions.push({
    field: DELETED_FIELD,
    base: false,
    server: true,
    incoming: false,
    result: true,
    winner: 'server',
    reason: 'delete wins over a concurrent update',
  });
  return { action: 'noop', result: input.server, deleted: true, outcome: 'conflict_resolved', fieldDecisions };
}

function collisionWinner(input: ConflictInput, field: string): { winner: 'incoming' | 'server'; reason: string } {
  if (input.strategy === 'FIELD_PRIORITY') {
    const serverPriority = input.serverFieldPriority[field] ?? input.serverDefaultPriority;
    if (input.incomingPriority > serverPriority) {
      return { winner: 'incoming', reason: `same field changed on both sides; incoming priority ${input.incomingPriority} > ${serverPriority}` };
    }
    if (input.incomingPriority < serverPriority) {
      return { winner: 'server', reason: `same field changed on both sides; server-side writer priority ${serverPriority} > ${input.incomingPriority}` };
    }
    return { winner: 'incoming', reason: `same field changed on both sides; equal priority ${serverPriority}, later arrival wins` };
  }
  return { winner: 'incoming', reason: 'same field changed on both sides; later arrival wins' };
}

function resolveUpdate(input: ConflictInput): ConflictResolution {
  const incoming = input.incoming ?? {};
  const result: RecordData = { ...input.server };
  const fieldDecisions: FieldDecision[] = [];
  let collided = false;

  for (const field of Object.keys(incoming)) {
    const decision: FieldDecision = {
      field,
      base: get(input.base, field),
      server: get(input.server, field),
      incoming: incoming[field],
      result: get(input.server, field),
      winner: 'same',
      reason: 'both sides hold the same value',
    };

    if (sameValue(input.server, incoming, field)) {
      fieldDecisions.push(decision);
      continue;
    }

    // Client resent the base value (it did not edit this field): keep the server's newer value.
    if (input.base !== null && sameValue(input.base, incoming, field)) {
      fieldDecisions.push({ ...decision, winner: 'server', reason: 'changed only by server; incoming sent the old value' });
      continue;
    }

    // With no base (create on an existing id), a field the server does not have counts as unchanged.
    const serverChanged = input.base === null ? has(input.server, field) : !sameValue(input.base, input.server, field);

    if (!serverChanged) {
      result[field] = incoming[field];
      fieldDecisions.push({ ...decision, result: incoming[field], winner: 'merged', reason: 'changed only by incoming' });
      continue;
    }

    collided = true;
    const { winner, reason } = collisionWinner(input, field);
    if (winner === 'incoming') result[field] = incoming[field];
    fieldDecisions.push({ ...decision, result: result[field], winner, reason });
  }

  const changed = Object.keys(incoming).some((f) => !sameValue(result, input.server, f));
  return {
    action: changed ? 'write' : 'noop',
    result,
    deleted: false,
    outcome: collided ? 'conflict_resolved' : 'merged',
    fieldDecisions,
  };
}

export function resolveConflict(input: ConflictInput): ConflictResolution {
  if (input.strategy === 'REJECT') return rejectAll(input);
  if (input.opType === 'delete') return resolveDelete(input);
  if (input.serverDeleted) return resolveUpdateOnDeleted(input);
  return resolveUpdate(input);
}
