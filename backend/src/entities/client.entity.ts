import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { bigintTransformer } from '../common/utils/bigint-transformer';

/**
 * A device or service that syncs with SyncGuard. Holds the per-client
 * synchronization state required by the brief ("track client sync state").
 */
@Entity({ name: 'clients' })
export class Client {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  /** SHA-256 of the API key. The plain key is shown once at registration. */
  @Column({ name: 'api_key_hash', type: 'varchar', length: 64, unique: true })
  apiKeyHash: string;

  /** First characters of the key, safe to display for identification. */
  @Column({ name: 'api_key_prefix', type: 'varchar', length: 16 })
  apiKeyPrefix: string;

  /** Used by the FIELD_PRIORITY strategy: higher wins a same-field collision. */
  @Column({ type: 'integer', default: 0 })
  priority: number;

  /** Highest change_seq this client has pulled. Its "last synchronization point". */
  @Column({ name: 'last_pull_cursor', type: 'bigint', default: 0, transformer: bigintTransformer })
  lastPullCursor: number;

  @Column({ name: 'last_pull_at', type: 'timestamptz', nullable: true })
  lastPullAt: Date | null;

  @Column({ name: 'last_push_at', type: 'timestamptz', nullable: true })
  lastPushAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
