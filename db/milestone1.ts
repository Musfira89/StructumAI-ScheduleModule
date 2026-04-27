// MIGRATION — Scheduling Module / Milestone 1 
// Tables: calendars, schedules, tasks, dependencies
//
// Run: npx tsx db/migrations/milestone1.ts

import pool from "./index";

async function migrate() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // ── CALENDARS ──────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS calendars (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id       UUID NOT NULL,
        project_id      UUID NOT NULL,
        name            TEXT NOT NULL,
        is_default      BOOLEAN NOT NULL DEFAULT false,
        workweek        JSONB NOT NULL DEFAULT '{"mon":[["08:00","17:00"]],"tue":[["08:00","17:00"]],"wed":[["08:00","17:00"]],"thu":[["08:00","17:00"]],"fri":[["08:00","17:00"]],"sat":[],"sun":[]}'::jsonb,
        holidays        JSONB NOT NULL DEFAULT '[]'::jsonb,
        exceptions      JSONB NOT NULL DEFAULT '[]'::jsonb,
        hours_per_day   NUMERIC NOT NULL DEFAULT 8,
        timezone        TEXT NOT NULL DEFAULT 'UTC',
        archived_at     TIMESTAMPTZ,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_calendars_project ON calendars(tenant_id, project_id);`);

    // ── SCHEDULES ──────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS schedules (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id           UUID NOT NULL,
        project_id          UUID NOT NULL,
        name                TEXT NOT NULL,
        project_start_date  DATE NOT NULL,
        timezone            TEXT NOT NULL DEFAULT 'UTC',
        default_calendar_id UUID REFERENCES calendars(id),
        critical_threshold  INTEGER NOT NULL DEFAULT 0,
        view_state          JSONB NOT NULL DEFAULT '{}'::jsonb,
        archived_at         TIMESTAMPTZ,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_schedules_project ON schedules(tenant_id, project_id);`);

    // ── TASKS ──────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS tasks (
        task_uid          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id       UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id         UUID NOT NULL,
        project_id        UUID NOT NULL,
        display_id        INTEGER NOT NULL,
        wbs               TEXT,
        parent_id         UUID REFERENCES tasks(task_uid) ON DELETE CASCADE,
        outline_level     INTEGER NOT NULL DEFAULT 0,
        sort_order        DOUBLE PRECISION NOT NULL DEFAULT 0,
        name              TEXT NOT NULL,
        duration_minutes  INTEGER NOT NULL DEFAULT 0,
        start_at          TIMESTAMPTZ,
        finish_at         TIMESTAMPTZ,
        is_milestone      BOOLEAN NOT NULL DEFAULT false,
        is_summary        BOOLEAN NOT NULL DEFAULT false,
        calendar_id       UUID REFERENCES calendars(id),
        constraint_type   TEXT NOT NULL DEFAULT 'ASAP',
        constraint_date   TIMESTAMPTZ,
        deadline          TIMESTAMPTZ,
        percent_complete  NUMERIC(5,2) NOT NULL DEFAULT 0,
        actual_start      TIMESTAMPTZ,
        actual_finish     TIMESTAMPTZ,
        remaining_minutes INTEGER,
        is_critical       BOOLEAN NOT NULL DEFAULT false,
        total_float_min   INTEGER,
        free_float_min    INTEGER,
        early_start       TIMESTAMPTZ,
        early_finish      TIMESTAMPTZ,
        late_start        TIMESTAMPTZ,
        late_finish       TIMESTAMPTZ,
        notes             TEXT,
        custom_fields     JSONB NOT NULL DEFAULT '{}'::jsonb,
        archived_at       TIMESTAMPTZ,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT chk_constraint_type CHECK (constraint_type IN ('ASAP','SNET','FNET','MSO','MFO'))
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tasks_schedule       ON tasks(schedule_id) WHERE archived_at IS NULL;`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tasks_parent         ON tasks(parent_id) WHERE archived_at IS NULL;`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tasks_schedule_sort  ON tasks(schedule_id, sort_order) WHERE archived_at IS NULL;`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_tasks_critical       ON tasks(schedule_id, is_critical) WHERE archived_at IS NULL;`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_tasks_display ON tasks(schedule_id, display_id) WHERE archived_at IS NULL;`);

    // ── DEPENDENCIES ──────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS dependencies (
        id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id           UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id             UUID NOT NULL,
        project_id            UUID NOT NULL,
        predecessor_task_uid  UUID NOT NULL REFERENCES tasks(task_uid) ON DELETE CASCADE,
        successor_task_uid    UUID NOT NULL REFERENCES tasks(task_uid) ON DELETE CASCADE,
        link_type             TEXT NOT NULL DEFAULT 'FS',
        lag_value             NUMERIC NOT NULL DEFAULT 0,
        lag_unit              TEXT NOT NULL DEFAULT 'd',
        is_driving            BOOLEAN NOT NULL DEFAULT false,
        created_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT chk_link_type CHECK (link_type IN ('FS','SS','FF','SF')),
        CONSTRAINT chk_lag_unit  CHECK (lag_unit IN ('m','h','d','w')),
        CONSTRAINT chk_no_self   CHECK (predecessor_task_uid <> successor_task_uid),
        CONSTRAINT uniq_dep      UNIQUE (predecessor_task_uid, successor_task_uid, link_type)
      );
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_dep_pred ON dependencies(predecessor_task_uid);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_dep_succ ON dependencies(successor_task_uid);`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_dep_schedule ON dependencies(schedule_id);`);

    // ── updated_at trigger (shared, idempotent) ───────────────
    await client.query(`
      CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);

    for (const t of ["calendars", "schedules", "tasks", "dependencies"]) {
      await client.query(`DROP TRIGGER IF EXISTS trg_${t}_updated_at ON ${t};`);
      await client.query(`
        CREATE TRIGGER trg_${t}_updated_at
        BEFORE UPDATE ON ${t}
        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
      `);
    }

    await client.query("COMMIT");
    console.log("✓ Milestone 1 migration complete (revised)");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("✗ Migration failed:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch(() => process.exit(1));