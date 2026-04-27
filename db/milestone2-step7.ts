// MIGRATION - Scheduling Module / Milestone 2 Step 7
// Adds single primary baseline tables.

import pool from "./index";

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(`
      CREATE TABLE IF NOT EXISTS schedule_baselines (
        baseline_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        project_id UUID NOT NULL,
        name TEXT NOT NULL DEFAULT 'Primary Baseline',
        captured_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        s3_key TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_schedule_primary_baseline
      ON schedule_baselines(schedule_id);
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schedule_baseline_tasks (
        baseline_task_uid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        baseline_id UUID NOT NULL REFERENCES schedule_baselines(baseline_id) ON DELETE CASCADE,
        task_uid UUID NOT NULL,
        display_id INTEGER NOT NULL,
        task_name TEXT NOT NULL,
        baseline_start TIMESTAMPTZ,
        baseline_finish TIMESTAMPTZ,
        baseline_duration_minutes INTEGER NOT NULL DEFAULT 0
      );
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_schedule_baseline_tasks_lookup
      ON schedule_baseline_tasks(baseline_id, task_uid);
    `);

    await client.query("COMMIT");
    console.log("Step 7 migration complete");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Step 7 migration failed:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(() => process.exit(1));
