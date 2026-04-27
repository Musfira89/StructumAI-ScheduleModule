// MIGRATION - Scheduling Module / Milestone 2 Step 6
// Adds persisted import job status for server-side import processing.

import pool from "./index";

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(`
      CREATE TABLE IF NOT EXISTS schedule_import_jobs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        project_id UUID NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        progress INTEGER NOT NULL DEFAULT 0,
        filename TEXT NOT NULL,
        file_key TEXT,
        content_type TEXT,
        mode TEXT NOT NULL DEFAULT 'import',
        preview_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
        detected_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
        mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
        result JSONB NOT NULL DEFAULT '{}'::jsonb,
        warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
        errors JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMPTZ
      );
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_schedule_import_jobs_schedule
      ON schedule_import_jobs(schedule_id, tenant_id, created_at DESC);
    `);

    await client.query(`
      CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await client.query(`DROP TRIGGER IF EXISTS trg_schedule_import_jobs_updated_at ON schedule_import_jobs;`);
    await client.query(`
      CREATE TRIGGER trg_schedule_import_jobs_updated_at
      BEFORE UPDATE ON schedule_import_jobs
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    `);

    await client.query("COMMIT");
    console.log("Step 6 migration complete");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Step 6 migration failed:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(() => process.exit(1));
