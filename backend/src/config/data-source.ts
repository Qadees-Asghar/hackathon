import 'reflect-metadata';
import path from 'path';
import { DataSource } from 'typeorm';
import { env } from './env';

const connection = env.DATABASE_URL
  ? { url: env.DATABASE_URL }
  : {
      host: env.DB_HOST,
      port: env.DB_PORT,
      username: env.DB_USERNAME,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
    };

/**
 * TypeORM data source. `synchronize` is off: the schema changes only through
 * migrations, so every teammate and CI get exactly the same tables.
 */
export const AppDataSource = new DataSource({
  type: 'postgres',
  ...connection,
  synchronize: false,
  ssl: env.DB_SSL === 'false' ? false : { rejectUnauthorized: env.DB_SSL === 'true' },
  // Tests trigger constraint errors on purpose; keep their output readable.
  logging: env.NODE_ENV === 'test' ? false : ['error', 'warn'],
  entities: [path.join(__dirname, '..', 'entities', '*.entity.{ts,js}')],
  migrations: [path.join(__dirname, '..', 'migrations', '*.{ts,js}')],
});
