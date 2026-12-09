import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { Strategy } from '../config/constants';
import type { RecordData } from './record.entity';

/** Per-field decision recorded for a conflict. Shape is part of the API contract. */
export interface FieldDecision {
  field: string;
  base: unknown;
  server: unknown;
  incoming: unknown;
  result: unknown;
  /** server: kept server value; incoming: took client value; same: both equal; merged: only one side changed */
  winner: 'server' | 'incoming' | 'same' | 'merged';
  reason: string;
}

/**
 * One row per detected conflict (stale baseVersion). Stores all three sides,
 * the strategy and every field decision, so the outcome is never silent.
 */
@Entity({ name: 'conflicts' })
export class Conflict {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The `operations.id` row that triggered the conflict. */
  @Column({ name: 'operation_ref', type: 'uuid' })
  operationRef: string;

  @Index('idx_conflicts_record_id')
  @Column({ name: 'record_id', type: 'uuid' })
  recordId: string;

  @Column({ name: 'client_id', type: 'uuid' })
  clientId: string;

  @Column({ type: 'varchar', length: 32 })
  strategy: Strategy;

  @Column({ name: 'base_version', type: 'integer' })
  baseVersion: number;

  @Column({ name: 'server_version', type: 'integer' })
  serverVersion: number;

  /** Null when the strategy rejected the change (nothing written). */
  @Column({ name: 'result_version', type: 'integer', nullable: true })
  resultVersion: number | null;

  @Column({ name: 'base_data', type: 'jsonb', nullable: true })
  baseData: RecordData | null;

  @Column({ name: 'server_data', type: 'jsonb' })
  serverData: RecordData;

  @Column({ name: 'incoming_data', type: 'jsonb', nullable: true })
  incomingData: RecordData | null;

  @Column({ name: 'result_data', type: 'jsonb', nullable: true })
  resultData: RecordData | null;

  @Column({ name: 'field_decisions', type: 'jsonb' })
  fieldDecisions: FieldDecision[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
