import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/utils/bigint-transformer';

/** Flat field map stored per record: field name -> scalar value. */
export type RecordData = Record<string, string | number | boolean | null>;

/**
 * Current state of one synchronized record. Named SyncRecord because
 * `Record` is a TypeScript built-in. History lives in `record_versions`.
 */
@Entity({ name: 'records' })
export class SyncRecord {
  /** Client-generated UUID allowed, so records can be created offline. */
  @PrimaryColumn('uuid')
  id: string;

  @Index('idx_records_collection')
  @Column({ type: 'varchar', length: 64 })
  collection: string;

  @Column({ type: 'jsonb' })
  data: RecordData;

  /** Starts at 1 on create; +1 on every accepted change. */
  @Column({ type: 'integer' })
  version: number;

  /** Soft delete (tombstone) so offline clients learn about deletions. */
  @Column({ type: 'boolean', default: false })
  deleted: boolean;

  /** Global sequence number of the latest change. Drives GET /sync/pull. */
  @Index('idx_records_change_seq', { unique: true })
  @Column({ name: 'change_seq', type: 'bigint', transformer: bigintTransformer })
  changeSeq: number;

  @Column({ name: 'created_by_client_id', type: 'uuid', nullable: true })
  createdByClientId: string | null;

  @Column({ name: 'updated_by_client_id', type: 'uuid', nullable: true })
  updatedByClientId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
