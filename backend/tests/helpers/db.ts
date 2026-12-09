import { AppDataSource } from '../../src/config/data-source';

/** Connects to the test database and applies any pending migrations. */
export async function setupTestDb(): Promise<void> {
  if (!AppDataSource.isInitialized) await AppDataSource.initialize();
  await AppDataSource.runMigrations();
}

/** Empties all data tables between tests, keeping the schema. */
export async function resetTestDb(): Promise<void> {
  await AppDataSource.query(
    `TRUNCATE "conflicts", "record_versions", "operations", "records", "clients" RESTART IDENTITY CASCADE`,
  );
}

export async function closeTestDb(): Promise<void> {
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
}
