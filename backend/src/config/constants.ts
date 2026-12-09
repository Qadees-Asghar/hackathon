/** Conflict-resolution strategies. See docs/API_CONTRACT.md and docs/CONFLICT_RESOLUTION.md. */
export const STRATEGIES = ['FIELD_MERGE_LWW', 'FIELD_PRIORITY', 'REJECT'] as const;
export type Strategy = (typeof STRATEGIES)[number];

/** Operation types a client can submit. */
export const OPERATION_TYPES = ['create', 'update', 'delete'] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];

/**
 * Outcome of one submitted operation, stored in `operations.outcome`.
 *  - applied:           baseVersion matched, change applied as-is (fast-forward)
 *  - merged:            stale baseVersion, but no field was changed on both sides
 *  - conflict_resolved: stale baseVersion and at least one field collided; strategy decided
 *  - rejected:          stale baseVersion under the REJECT strategy; nothing changed
 *  - duplicate:         operationId already processed for this client; original result returned
 *  - invalid:           the operation cannot apply (unknown record, collection mismatch, ...)
 */
export const OUTCOMES = [
  'applied',
  'merged',
  'conflict_resolved',
  'rejected',
  'duplicate',
  'invalid',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Postgres sequence that orders every accepted change globally (the sync cursor). */
export const CHANGE_SEQUENCE = 'record_change_seq';

/** Advisory-lock key serialising change-feed commits. See docs/PLAN.md decision D4. */
export const CHANGE_FEED_LOCK_KEY = 74_201_001;
