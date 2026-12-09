import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { OperationType, Outcome, Strategy } from '../config/constants';

/**
 * Every operation a client submits, whatever happened to it. Serves two
 * purposes: idempotency (unique client_id + operation_id, stored response) and
 * the audit trail of updates.
 */
@Entity({ name: 'operations' })
@Index('uq_operations_client_operation', ['clientId', 'operationId'], { unique: true })
export class Operation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'client_id', type: 'uuid' })
  clientId: string;

  /** Client-generated id; the idempotency key. */
  @Column({ name: 'operation_id', type: 'varchar', length: 64 })
  operationId: string;

  /** Not a foreign key: invalid operations may name a record that does not exist. */
  @Index('idx_operations_record_id')
  @Column({ name: 'record_id', type: 'uuid', nullable: true })
  recordId: string | null;

  @Column({ name: 'op_type', type: 'enum', enum: ['create', 'update', 'delete'], enumName: 'op_type_enum' })
  opType: OperationType;

  @Column({ name: 'base_version', type: 'integer', nullable: true })
  baseVersion: number | null;

  @Column({ type: 'jsonb', nullable: true })
  payload: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  strategy: Strategy | null;

  @Column({
    type: 'enum',
    enum: ['applied', 'merged', 'conflict_resolved', 'rejected', 'duplicate', 'invalid'],
    enumName: 'outcome_enum',
  })
  outcome: Outcome;

  @Column({ name: 'result_version', type: 'integer', nullable: true })
  resultVersion: number | null;

  /** Exact result returned to the client; replayed verbatim on a duplicate. */
  @Column({ type: 'jsonb' })
  response: Record<string, unknown>;

  @Index('idx_operations_created_at')
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
