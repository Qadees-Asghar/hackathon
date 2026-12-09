import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';
import { bigintTransformer } from '../common/utils/bigint-transformer';
import { OperationType } from '../config/constants';
import type { RecordData } from './record.entity';

/**
 * Immutable snapshot of every accepted version of a record. Needed for the
 * three-way merge: the server looks up the state the client based its edit on.
 */
@Entity({ name: 'record_versions' })
export class RecordVersion {
  @PrimaryColumn({ name: 'record_id', type: 'uuid' })
  recordId: string;

  @PrimaryColumn({ type: 'integer' })
  version: number;

  @Column({ type: 'jsonb' })
  data: RecordData;

  @Column({ type: 'boolean', default: false })
  deleted: boolean;

  @Column({ name: 'op_type', type: 'enum', enum: ['create', 'update', 'delete'], enumName: 'op_type_enum' })
  opType: OperationType;

  @Column({ name: 'client_id', type: 'uuid', nullable: true })
  clientId: string | null;

  /** The `operations.id` row that produced this version. */
  @Column({ name: 'operation_ref', type: 'uuid', nullable: true })
  operationRef: string | null;

  @Column({ name: 'change_seq', type: 'bigint', transformer: bigintTransformer })
  changeSeq: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
