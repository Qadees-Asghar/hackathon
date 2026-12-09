import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SyncGuard schema v1. Documented in docs/DATABASE.md; any change here must be
 * agreed with the team and go in a NEW migration, never an edit of this one.
 */
export class InitialSchema1765300000000 implements MigrationInterface {
  name = 'InitialSchema1765300000000';

  public async up(q: QueryRunner): Promise<void> {
    // Global ordering of every accepted change (the sync cursor).
    await q.query(`CREATE SEQUENCE "record_change_seq" AS bigint START 1`);

    await q.query(`CREATE TYPE "op_type_enum" AS ENUM ('create', 'update', 'delete')`);
    await q.query(`
      CREATE TYPE "outcome_enum" AS ENUM
        ('applied', 'merged', 'conflict_resolved', 'rejected', 'duplicate', 'invalid')`);

    await q.query(`
      CREATE TABLE "clients" (
        "id"               uuid         NOT NULL DEFAULT gen_random_uuid(),
        "name"             varchar(100) NOT NULL,
        "api_key_hash"     varchar(64)  NOT NULL,
        "api_key_prefix"   varchar(16)  NOT NULL,
        "priority"         integer      NOT NULL DEFAULT 0,
        "last_pull_cursor" bigint       NOT NULL DEFAULT 0,
        "last_pull_at"     timestamptz,
        "last_push_at"     timestamptz,
        "created_at"       timestamptz  NOT NULL DEFAULT now(),
        CONSTRAINT "pk_clients" PRIMARY KEY ("id"),
        CONSTRAINT "uq_clients_api_key_hash" UNIQUE ("api_key_hash")
      )`);

    await q.query(`
      CREATE TABLE "records" (
        "id"                   uuid        NOT NULL,
        "collection"           varchar(64) NOT NULL,
        "data"                 jsonb       NOT NULL,
        "version"              integer     NOT NULL,
        "deleted"              boolean     NOT NULL DEFAULT false,
        "change_seq"           bigint      NOT NULL,
        "created_by_client_id" uuid,
        "updated_by_client_id" uuid,
        "created_at"           timestamptz NOT NULL DEFAULT now(),
        "updated_at"           timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_records" PRIMARY KEY ("id"),
        CONSTRAINT "ck_records_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "ck_records_data_object" CHECK (jsonb_typeof("data") = 'object'),
        CONSTRAINT "fk_records_created_by" FOREIGN KEY ("created_by_client_id")
          REFERENCES "clients"("id") ON DELETE SET NULL,
        CONSTRAINT "fk_records_updated_by" FOREIGN KEY ("updated_by_client_id")
          REFERENCES "clients"("id") ON DELETE SET NULL
      )`);
    await q.query(`CREATE INDEX "idx_records_collection" ON "records" ("collection")`);
    await q.query(`CREATE UNIQUE INDEX "idx_records_change_seq" ON "records" ("change_seq")`);

    await q.query(`
      CREATE TABLE "operations" (
        "id"             uuid          NOT NULL DEFAULT gen_random_uuid(),
        "client_id"      uuid          NOT NULL,
        "operation_id"   varchar(64)   NOT NULL,
        "record_id"      uuid,
        "op_type"        "op_type_enum" NOT NULL,
        "base_version"   integer,
        "payload"        jsonb,
        "strategy"       varchar(32),
        "outcome"        "outcome_enum" NOT NULL,
        "result_version" integer,
        "response"       jsonb         NOT NULL,
        "created_at"     timestamptz   NOT NULL DEFAULT now(),
        CONSTRAINT "pk_operations" PRIMARY KEY ("id"),
        CONSTRAINT "ck_operations_strategy"
          CHECK ("strategy" IS NULL OR "strategy" IN ('FIELD_MERGE_LWW', 'FIELD_PRIORITY', 'REJECT')),
        CONSTRAINT "fk_operations_client" FOREIGN KEY ("client_id")
          REFERENCES "clients"("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_operations_client_operation" ON "operations" ("client_id", "operation_id")`,
    );
    await q.query(`CREATE INDEX "idx_operations_record_id" ON "operations" ("record_id")`);
    await q.query(`CREATE INDEX "idx_operations_created_at" ON "operations" ("created_at")`);

    await q.query(`
      CREATE TABLE "record_versions" (
        "record_id"     uuid           NOT NULL,
        "version"       integer        NOT NULL,
        "data"          jsonb          NOT NULL,
        "deleted"       boolean        NOT NULL DEFAULT false,
        "op_type"       "op_type_enum" NOT NULL,
        "client_id"     uuid,
        "operation_ref" uuid,
        "change_seq"    bigint         NOT NULL,
        "created_at"    timestamptz    NOT NULL DEFAULT now(),
        CONSTRAINT "pk_record_versions" PRIMARY KEY ("record_id", "version"),
        CONSTRAINT "fk_record_versions_record" FOREIGN KEY ("record_id")
          REFERENCES "records"("id") ON DELETE CASCADE,
        CONSTRAINT "fk_record_versions_client" FOREIGN KEY ("client_id")
          REFERENCES "clients"("id") ON DELETE SET NULL,
        CONSTRAINT "fk_record_versions_operation" FOREIGN KEY ("operation_ref")
          REFERENCES "operations"("id") ON DELETE SET NULL
      )`);

    await q.query(`
      CREATE TABLE "conflicts" (
        "id"              uuid        NOT NULL DEFAULT gen_random_uuid(),
        "operation_ref"   uuid        NOT NULL,
        "record_id"       uuid        NOT NULL,
        "client_id"       uuid        NOT NULL,
        "strategy"        varchar(32) NOT NULL,
        "base_version"    integer     NOT NULL,
        "server_version"  integer     NOT NULL,
        "result_version"  integer,
        "base_data"       jsonb,
        "server_data"     jsonb       NOT NULL,
        "incoming_data"   jsonb,
        "result_data"     jsonb,
        "field_decisions" jsonb       NOT NULL DEFAULT '[]',
        "created_at"      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_conflicts" PRIMARY KEY ("id"),
        CONSTRAINT "ck_conflicts_strategy"
          CHECK ("strategy" IN ('FIELD_MERGE_LWW', 'FIELD_PRIORITY', 'REJECT')),
        CONSTRAINT "fk_conflicts_operation" FOREIGN KEY ("operation_ref")
          REFERENCES "operations"("id") ON DELETE CASCADE,
        CONSTRAINT "fk_conflicts_record" FOREIGN KEY ("record_id")
          REFERENCES "records"("id") ON DELETE CASCADE,
        CONSTRAINT "fk_conflicts_client" FOREIGN KEY ("client_id")
          REFERENCES "clients"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "idx_conflicts_record_id" ON "conflicts" ("record_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "conflicts"`);
    await q.query(`DROP TABLE "record_versions"`);
    await q.query(`DROP TABLE "operations"`);
    await q.query(`DROP TABLE "records"`);
    await q.query(`DROP TABLE "clients"`);
    await q.query(`DROP TYPE "outcome_enum"`);
    await q.query(`DROP TYPE "op_type_enum"`);
    await q.query(`DROP SEQUENCE "record_change_seq"`);
  }
}
