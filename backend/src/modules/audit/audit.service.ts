import { AppDataSource } from '../../config/data-source';
import { AuditQuery, ConflictsQuery } from './audit.dto';

/** Builds "WHERE a = $1 AND b = $2" from the filters that are set. */
function where(filters: [string, unknown][]): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  for (const [column, value] of filters) {
    if (value === undefined) continue;
    params.push(value);
    parts.push(`${column} $${params.length}`);
  }
  return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

const iso = (d: Date | string) => new Date(d).toISOString();

/** Read-only views over the audit tables (requirement 6). */
export const auditService = {
  /** Every submitted operation, whatever its outcome. Newest first. */
  async operations(q: AuditQuery) {
    const w = where([
      ['o.record_id =', q.recordId],
      ['o.client_id =', q.clientId],
      ['o.outcome =', q.outcome],
      ['o.created_at <', q.before],
    ]);
    const rows = await AppDataSource.query(
      `SELECT o.id, o.client_id, c.name AS client_name, o.operation_id, o.record_id, o.op_type,
              o.base_version, o.result_version, o.strategy, o.outcome, o.payload, o.created_at,
              cf.id AS conflict_id
         FROM operations o
         JOIN clients c ON c.id = o.client_id
         LEFT JOIN conflicts cf ON cf.operation_ref = o.id
         ${w.sql}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ${q.limit}`,
      w.params,
    );
    return {
      items: rows.map((r: Record<string, any>) => ({
        id: r.id,
        clientId: r.client_id,
        clientName: r.client_name,
        operationId: r.operation_id,
        recordId: r.record_id,
        type: r.op_type,
        baseVersion: r.base_version,
        resultVersion: r.result_version,
        strategy: r.strategy,
        outcome: r.outcome,
        conflictId: r.conflict_id,
        payload: r.payload,
        createdAt: iso(r.created_at),
      })),
    };
  },

  /** Conflict outcomes with all three versions and the per-field decisions. Newest first. */
  async conflicts(q: ConflictsQuery) {
    const w = where([
      ['cf.record_id =', q.recordId],
      ['cf.client_id =', q.clientId],
    ]);
    const rows = await AppDataSource.query(
      `SELECT cf.*, c.name AS client_name, o.operation_id
         FROM conflicts cf
         JOIN clients c ON c.id = cf.client_id
         JOIN operations o ON o.id = cf.operation_ref
         ${w.sql}
        ORDER BY cf.created_at DESC, cf.id DESC
        LIMIT ${q.limit}`,
      w.params,
    );
    return {
      items: rows.map((r: Record<string, any>) => ({
        id: r.id,
        recordId: r.record_id,
        clientId: r.client_id,
        clientName: r.client_name,
        operationId: r.operation_id,
        strategy: r.strategy,
        baseVersion: r.base_version,
        serverVersion: r.server_version,
        resultVersion: r.result_version,
        baseData: r.base_data,
        serverData: r.server_data,
        incomingData: r.incoming_data,
        resultData: r.result_data,
        fieldDecisions: r.field_decisions,
        createdAt: iso(r.created_at),
      })),
    };
  },

  /** Every stored version of one record, oldest first. Null if the record never existed. */
  async history(recordId: string) {
    const rows = await AppDataSource.query(
      `SELECT v.version, v.data, v.deleted, v.op_type, v.client_id, o.operation_id, v.change_seq, v.created_at
         FROM record_versions v
         LEFT JOIN operations o ON o.id = v.operation_ref
        WHERE v.record_id = $1
        ORDER BY v.version ASC`,
      [recordId],
    );
    if (rows.length === 0) return null;
    return {
      recordId,
      versions: rows.map((r: Record<string, any>) => ({
        version: r.version,
        data: r.data,
        deleted: r.deleted,
        opType: r.op_type,
        clientId: r.client_id,
        operationId: r.operation_id,
        changeSeq: Number(r.change_seq),
        createdAt: iso(r.created_at),
      })),
    };
  },
};
