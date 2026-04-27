// MIGRATION - Scheduling Module / Milestone 2 Step 5
// Adds saved views and construction-specific task fields.

import pool from "./index";

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(`
      ALTER TABLE tasks
        ADD COLUMN IF NOT EXISTS area TEXT,
        ADD COLUMN IF NOT EXISTS trade TEXT,
        ADD COLUMN IF NOT EXISTS zone TEXT,
        ADD COLUMN IF NOT EXISTS building TEXT,
        ADD COLUMN IF NOT EXISTS level_floor TEXT,
        ADD COLUMN IF NOT EXISTS work_package TEXT,
        ADD COLUMN IF NOT EXISTS responsible_company TEXT,
        ADD COLUMN IF NOT EXISTS is_long_lead BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS is_permit_inspection BOOLEAN NOT NULL DEFAULT false;
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schedule_views (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id   UUID NOT NULL,
        name        TEXT NOT NULL,
        is_default  BOOLEAN NOT NULL DEFAULT false,
        columns     JSONB NOT NULL DEFAULT '[]'::jsonb,
        filters     JSONB NOT NULL DEFAULT '[]'::jsonb,
        sort_by     JSONB,
        group_by    TEXT,
        timescale   TEXT NOT NULL DEFAULT 'week',
        created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_schedule_views_schedule
      ON schedule_views(schedule_id, tenant_id);
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_schedule_views_name
      ON schedule_views(schedule_id, tenant_id, lower(name));
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_tasks_construction_filters
      ON tasks(schedule_id, area, trade, building, level_floor)
      WHERE archived_at IS NULL;
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_tasks_long_lead
      ON tasks(schedule_id, is_long_lead)
      WHERE archived_at IS NULL;
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_tasks_permit_inspection
      ON tasks(schedule_id, is_permit_inspection)
      WHERE archived_at IS NULL;
    `);

    await client.query(`
      CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await client.query(`DROP TRIGGER IF EXISTS trg_schedule_views_updated_at ON schedule_views;`);
    await client.query(`
      CREATE TRIGGER trg_schedule_views_updated_at
      BEFORE UPDATE ON schedule_views
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    `);

    await client.query("COMMIT");
    console.log("Step 5 migration complete");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Step 5 migration failed:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(() => process.exit(1));
