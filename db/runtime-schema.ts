import { promises as fs } from "node:fs";
import path from "node:path";
import type { PoolClient } from "pg";
import pool, { DB_SCHEMA } from "./index";

const STORAGE_FILE = path.join(process.cwd(), "db", "data", "scheduler.json");
const DEFAULT_TENANT_ID =
  process.env.DEV_TENANT_ID?.trim() || "11111111-1111-1111-1111-111111111111";
const DEFAULT_PROJECT_ID = "11111111-1111-1111-1111-111111111111";

let readyPromise: Promise<void> | null = null;

export async function ensureRuntimeSchema() {
  if (!readyPromise) {
    readyPromise = prepareRuntimeSchema().catch((error) => {
      readyPromise = null;
      throw error;
    });
  }
  return readyPromise;
}

async function prepareRuntimeSchema() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // On the shared platform DB the scheduling tables live in their own
    // `schedule` schema so they don't collide with the API's public.* tables.
    // Locally (DB_SCHEMA=public) we stay in public so existing data is read.
    if (DB_SCHEMA !== "public") {
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${DB_SCHEMA};`);
    }
    await client.query(
      `SET LOCAL search_path TO ${DB_SCHEMA === "public" ? "public" : `${DB_SCHEMA}, public`};`
    );
    await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS calendars (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        project_id UUID NOT NULL,
        name TEXT NOT NULL,
        is_default BOOLEAN NOT NULL DEFAULT false,
        workweek JSONB NOT NULL DEFAULT '{"mon":[["08:00","17:00"]],"tue":[["08:00","17:00"]],"wed":[["08:00","17:00"]],"thu":[["08:00","17:00"]],"fri":[["08:00","17:00"]],"sat":[],"sun":[]}'::jsonb,
        holidays JSONB NOT NULL DEFAULT '[]'::jsonb,
        exceptions JSONB NOT NULL DEFAULT '[]'::jsonb,
        hours_per_day NUMERIC NOT NULL DEFAULT 8,
        timezone TEXT NOT NULL DEFAULT 'UTC',
        allow_weekend_work BOOLEAN NOT NULL DEFAULT false,
        archived_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schedules (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        project_id UUID NOT NULL,
        name TEXT NOT NULL,
        project_start_date DATE NOT NULL,
        timezone TEXT NOT NULL DEFAULT 'UTC',
        default_calendar_id UUID REFERENCES calendars(id),
        critical_threshold INTEGER NOT NULL DEFAULT 0,
        view_state JSONB NOT NULL DEFAULT '{}'::jsonb,
        archived_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS tasks (
        task_uid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        project_id UUID NOT NULL,
        display_id INTEGER NOT NULL,
        wbs TEXT,
        parent_id UUID REFERENCES tasks(task_uid) ON DELETE CASCADE,
        outline_level INTEGER NOT NULL DEFAULT 0,
        sort_order DOUBLE PRECISION NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        duration_minutes INTEGER NOT NULL DEFAULT 0,
        start_at TIMESTAMPTZ,
        finish_at TIMESTAMPTZ,
        is_milestone BOOLEAN NOT NULL DEFAULT false,
        is_summary BOOLEAN NOT NULL DEFAULT false,
        calendar_id UUID REFERENCES calendars(id),
        constraint_type TEXT NOT NULL DEFAULT 'ASAP',
        constraint_date TIMESTAMPTZ,
        deadline TIMESTAMPTZ,
        percent_complete NUMERIC(5,2) NOT NULL DEFAULT 0,
        actual_start TIMESTAMPTZ,
        actual_finish TIMESTAMPTZ,
        remaining_minutes INTEGER,
        is_critical BOOLEAN NOT NULL DEFAULT false,
        total_float_min INTEGER,
        free_float_min INTEGER,
        early_start TIMESTAMPTZ,
        early_finish TIMESTAMPTZ,
        late_start TIMESTAMPTZ,
        late_finish TIMESTAMPTZ,
        notes TEXT,
        custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
        area TEXT,
        trade TEXT,
        zone TEXT,
        building TEXT,
        level_floor TEXT,
        work_package TEXT,
        responsible_company TEXT,
        is_long_lead BOOLEAN NOT NULL DEFAULT false,
        is_permit_inspection BOOLEAN NOT NULL DEFAULT false,
        weekend_work_override BOOLEAN NOT NULL DEFAULT false,
        sat_work_override BOOLEAN NOT NULL DEFAULT false,
        sun_work_override BOOLEAN NOT NULL DEFAULT false,
        archived_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT chk_constraint_type CHECK (constraint_type IN ('ASAP','SNET','FNET','MSO','MFO'))
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS dependencies (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        project_id UUID NOT NULL,
        predecessor_task_uid UUID NOT NULL REFERENCES tasks(task_uid) ON DELETE CASCADE,
        successor_task_uid UUID NOT NULL REFERENCES tasks(task_uid) ON DELETE CASCADE,
        link_type TEXT NOT NULL DEFAULT 'FS',
        lag_value NUMERIC NOT NULL DEFAULT 0,
        lag_unit TEXT NOT NULL DEFAULT 'd',
        is_driving BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT chk_link_type CHECK (link_type IN ('FS','SS','FF','SF')),
        CONSTRAINT chk_lag_unit CHECK (lag_unit IN ('m','h','d','w')),
        CONSTRAINT chk_no_self CHECK (predecessor_task_uid <> successor_task_uid),
        CONSTRAINT uniq_dep UNIQUE (predecessor_task_uid, successor_task_uid, link_type)
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schedule_views (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        name TEXT NOT NULL,
        is_default BOOLEAN NOT NULL DEFAULT false,
        columns JSONB NOT NULL DEFAULT '[]'::jsonb,
        filters JSONB NOT NULL DEFAULT '[]'::jsonb,
        sort_by JSONB,
        group_by TEXT,
        timescale TEXT NOT NULL DEFAULT 'week',
        task_uids JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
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
      CREATE TABLE IF NOT EXISTS schedule_templates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'Custom',
        is_builtin BOOLEAN NOT NULL DEFAULT false,
        task_count INTEGER NOT NULL DEFAULT 0,
        dependency_count INTEGER NOT NULL DEFAULT 0,
        tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
        dependencies JSONB NOT NULL DEFAULT '[]'::jsonb,
        calendar JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS scheduler_runtime_meta (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Links schedule tasks to docs in public.documents (the API's table).
    // No FK on document_id — plans/schedule do not own that row's lifecycle.
    await client.query(`
      CREATE TABLE IF NOT EXISTS task_documents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL,
        task_uid UUID NOT NULL REFERENCES tasks(task_uid) ON DELETE CASCADE,
        document_id UUID NOT NULL,
        attached_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (task_uid, document_id)
      );
    `);
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_task_documents_task ON task_documents(task_uid);`
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_task_documents_doc ON task_documents(document_id);`
    );

    await client.query(`
      ALTER TABLE calendars
        ADD COLUMN IF NOT EXISTS allow_weekend_work BOOLEAN NOT NULL DEFAULT false;
    `);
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
        ADD COLUMN IF NOT EXISTS is_permit_inspection BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS weekend_work_override BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS sat_work_override BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS sun_work_override BOOLEAN NOT NULL DEFAULT false;
    `);
    await client.query(`
      ALTER TABLE schedule_views
        ADD COLUMN IF NOT EXISTS task_uids JSONB;
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_calendars_project ON calendars(tenant_id, project_id);
      CREATE INDEX IF NOT EXISTS idx_schedules_project ON schedules(tenant_id, project_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_schedule ON tasks(schedule_id) WHERE archived_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id) WHERE archived_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_tasks_schedule_sort ON tasks(schedule_id, sort_order) WHERE archived_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_tasks_critical ON tasks(schedule_id, is_critical) WHERE archived_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_dep_schedule ON dependencies(schedule_id);
      CREATE INDEX IF NOT EXISTS idx_dep_pred ON dependencies(predecessor_task_uid);
      CREATE INDEX IF NOT EXISTS idx_dep_succ ON dependencies(successor_task_uid);
      CREATE INDEX IF NOT EXISTS idx_schedule_views_schedule ON schedule_views(schedule_id, tenant_id);
      CREATE INDEX IF NOT EXISTS idx_schedule_import_jobs_schedule ON schedule_import_jobs(schedule_id, tenant_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_schedule_baseline_tasks_lookup ON schedule_baseline_tasks(baseline_id, task_uid);
      CREATE INDEX IF NOT EXISTS idx_schedule_templates_tenant ON schedule_templates(tenant_id, is_builtin, lower(name));
    `);

    await client.query(`
      CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
      BEGIN
        NEW.updated_at = CURRENT_TIMESTAMP;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    for (const table of [
      "calendars",
      "schedules",
      "tasks",
      "dependencies",
      "schedule_views",
      "schedule_import_jobs",
      "schedule_templates",
    ]) {
      await client.query(`DROP TRIGGER IF EXISTS trg_${table}_updated_at ON ${table};`);
      await client.query(`
        CREATE TRIGGER trg_${table}_updated_at
        BEFORE UPDATE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION set_updated_at();
      `);
    }

    // ── Demo / seed data ─────────────────────────────────────────
    // Seed the bundled dummy schedules (db/data/scheduler.json) when EITHER:
    //   • DB_SCHEMA = public        → local standalone dev, OR
    //   • SEED_DEMO_DATA = "true"   → an explicit demo/UAT deploy on the shared DB.
    // Imported rows are tagged with DEFAULT_TENANT_ID (= DEV_TENANT_ID) and, when
    // DEMO_PROJECT_ID is set, re-pointed at that REAL project so the tester can open
    // them from the platform. A normal production deploy (DB_SCHEMA=schedule, no
    // flag) seeds nothing. The import is idempotent via the marker below.
    const wantDemoSeed =
      DB_SCHEMA === "public" || process.env.SEED_DEMO_DATA === "true";

    if (wantDemoSeed) {
      const legacyImportMarker = await client.query(
        `SELECT 1 FROM scheduler_runtime_meta WHERE key = 'legacy_json_import_v1' LIMIT 1`
      );
      if (legacyImportMarker.rowCount === 0) {
        const importCounts = await migrateLegacyJsonStore(client);
        await client.query(
          `INSERT INTO scheduler_runtime_meta (key, value)
           VALUES ($1, $2::jsonb)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [
            "legacy_json_import_v1",
            JSON.stringify({ imported_at: new Date().toISOString(), ...importCounts }),
          ]
        );
      }
    }

    // LOCAL DEV ONLY: the standalone module has no platform `projects` table, but
    // the home picker reads public.projects. Provision a minimal one + a Default
    // Project so local data is reachable. NEVER done on the shared platform DB —
    // there the platform owns projects (RLS + created_by/tenant FKs); a demo/UAT
    // deploy instead points the imported schedules at a real project via
    // DEMO_PROJECT_ID, so we don't write to the platform's projects table at all.
    if (DB_SCHEMA === "public") {
      await client.query(`
        CREATE TABLE IF NOT EXISTS public.projects (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tenant_id UUID NOT NULL,
          name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          location TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await client.query(
        `INSERT INTO public.projects (id, tenant_id, name, status)
         VALUES ($1, $2, 'Default Project', 'active')
         ON CONFLICT (id) DO NOTHING`,
        [DEFAULT_PROJECT_ID, DEFAULT_TENANT_ID]
      );
      await client.query(
        `INSERT INTO public.projects (id, tenant_id, name, status)
         SELECT DISTINCT s.project_id, s.tenant_id,
                'Project ' || left(s.project_id::text, 8), 'active'
         FROM schedules s
         WHERE s.project_id <> $1
         ON CONFLICT (id) DO NOTHING`,
        [DEFAULT_PROJECT_ID]
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function migrateLegacyJsonStore(client: PoolClient) {
  let raw: string;
  try {
    raw = await fs.readFile(STORAGE_FILE, "utf8");
  } catch {
    return zeroImportCounts();
  }

  const trimmed = raw.trim();
  if (!trimmed) return zeroImportCounts();

  let parsed: any;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return zeroImportCounts();
  }

  const calendars = Array.isArray(parsed.calendars) ? parsed.calendars : [];
  const schedules = Array.isArray(parsed.schedules) ? parsed.schedules : [];
  const tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
  const dependencies = Array.isArray(parsed.dependencies) ? parsed.dependencies : [];
  const savedViews = Array.isArray(parsed.savedViews) ? parsed.savedViews : [];
  const baselines = Array.isArray(parsed.baselines) ? parsed.baselines : [];
  const baselineTasks = Array.isArray(parsed.baselineTasks) ? parsed.baselineTasks : [];
  const importJobs = Array.isArray(parsed.importJobs) ? parsed.importJobs : [];
  const templates = Array.isArray(parsed.templates) ? parsed.templates : [];

  // Demo/UAT only: re-point every imported row at a REAL platform project so the
  // tester can open the data (tenant is already remapped via normalizeTenantId).
  // DEMO_PROJECT_ID must be an existing project id for DEV_TENANT_ID's tenant.
  const demoProjectId = process.env.DEMO_PROJECT_ID?.trim();
  if (demoProjectId) {
    for (const coll of [calendars, schedules, tasks, dependencies, importJobs, baselines]) {
      for (const row of coll) {
        if (row && typeof row === "object" && "project_id" in row) {
          (row as { project_id?: string }).project_id = demoProjectId;
        }
      }
    }
  }

  // Some schedules/tasks may point at a calendar that wasn't exported (e.g. an
  // archived one). Those refs would violate the calendars(id) FK and abort the
  // whole import, so null them out — the engine falls back to a standard calendar.
  const importedCalendarIds = new Set(
    calendars.map((c: { id?: string }) => c.id).filter(Boolean)
  );
  const resolveCalendarId = (id: string | null | undefined) =>
    id && importedCalendarIds.has(id) ? id : null;

  for (const calendar of calendars) {
    await client.query(
      `
        INSERT INTO calendars (
          id, tenant_id, project_id, name, is_default, workweek, holidays, exceptions,
          hours_per_day, timezone, allow_weekend_work, archived_at, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb,
          $9, $10, $11, $12, $13, $14
        )
        ON CONFLICT (id) DO UPDATE SET
          tenant_id = EXCLUDED.tenant_id,
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          is_default = EXCLUDED.is_default,
          workweek = EXCLUDED.workweek,
          holidays = EXCLUDED.holidays,
          exceptions = EXCLUDED.exceptions,
          hours_per_day = EXCLUDED.hours_per_day,
          timezone = EXCLUDED.timezone,
          allow_weekend_work = EXCLUDED.allow_weekend_work,
          archived_at = EXCLUDED.archived_at,
          updated_at = EXCLUDED.updated_at
      `,
      [
        calendar.id,
        normalizeTenantId(calendar.tenant_id),
        calendar.project_id,
        calendar.name,
        Boolean(calendar.is_default),
        stringifyJson(calendar.workweek ?? {}),
        stringifyJson(calendar.holidays ?? []),
        stringifyJson(calendar.exceptions ?? []),
        Number(calendar.hours_per_day ?? 8),
        calendar.timezone ?? "UTC",
        Boolean(calendar.allow_weekend_work),
        calendar.archived_at ?? null,
        calendar.created_at ?? new Date().toISOString(),
        calendar.updated_at ?? calendar.created_at ?? new Date().toISOString(),
      ]
    );
  }

  for (const schedule of schedules) {
    await client.query(
      `
        INSERT INTO schedules (
          id, tenant_id, project_id, name, project_start_date, timezone,
          default_calendar_id, critical_threshold, view_state, archived_at, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5::date, $6,
          $7, $8, $9::jsonb, $10, $11, $12
        )
        ON CONFLICT (id) DO UPDATE SET
          tenant_id = EXCLUDED.tenant_id,
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          project_start_date = EXCLUDED.project_start_date,
          timezone = EXCLUDED.timezone,
          default_calendar_id = EXCLUDED.default_calendar_id,
          critical_threshold = EXCLUDED.critical_threshold,
          view_state = EXCLUDED.view_state,
          archived_at = EXCLUDED.archived_at,
          updated_at = EXCLUDED.updated_at
      `,
      [
        schedule.id,
        normalizeTenantId(schedule.tenant_id),
        schedule.project_id,
        schedule.name,
        toDateOnly(schedule.project_start_date),
        schedule.timezone ?? "UTC",
        resolveCalendarId(schedule.default_calendar_id),
        Number(schedule.critical_threshold ?? 0),
        stringifyJson(schedule.view_state ?? {}),
        schedule.archived_at ?? null,
        schedule.created_at ?? new Date().toISOString(),
        schedule.updated_at ?? schedule.created_at ?? new Date().toISOString(),
      ]
    );
  }

  const importedScheduleIds = schedules.map((schedule) => schedule.id).filter(Boolean);
  if (importedScheduleIds.length > 0) {
    await client.query(
      `DELETE FROM dependencies WHERE schedule_id = ANY($1::uuid[])`,
      [importedScheduleIds]
    );
    await client.query(
      `DELETE FROM tasks WHERE schedule_id = ANY($1::uuid[])`,
      [importedScheduleIds]
    );
    await client.query(
      `DELETE FROM schedule_views WHERE schedule_id = ANY($1::uuid[])`,
      [importedScheduleIds]
    );
    await client.query(
      `DELETE FROM schedule_import_jobs WHERE schedule_id = ANY($1::uuid[])`,
      [importedScheduleIds]
    );
    await client.query(
      `DELETE FROM schedule_baselines WHERE schedule_id = ANY($1::uuid[])`,
      [importedScheduleIds]
    );
  }

  for (const task of tasks) {
    await client.query(
      `
        INSERT INTO tasks (
          task_uid, schedule_id, tenant_id, project_id, display_id, wbs, parent_id,
          outline_level, sort_order, name, duration_minutes, start_at, finish_at,
          is_milestone, is_summary, calendar_id, constraint_type, constraint_date,
          deadline, percent_complete, actual_start, actual_finish, remaining_minutes,
          is_critical, total_float_min, free_float_min, early_start, early_finish,
          late_start, late_finish, notes, custom_fields, area, trade, zone, building,
          level_floor, work_package, responsible_company, is_long_lead,
          is_permit_inspection, weekend_work_override, sat_work_override,
          sun_work_override, archived_at, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17, $18,
          $19, $20, $21, $22, $23,
          $24, $25, $26, $27, $28,
          $29, $30, $31, $32::jsonb, $33, $34, $35, $36,
          $37, $38, $39, $40,
          $41, $42, $43, $44, $45, $46, $47
        )
        ON CONFLICT (task_uid) DO UPDATE SET
          schedule_id = EXCLUDED.schedule_id,
          tenant_id = EXCLUDED.tenant_id,
          project_id = EXCLUDED.project_id,
          display_id = EXCLUDED.display_id,
          wbs = EXCLUDED.wbs,
          parent_id = EXCLUDED.parent_id,
          outline_level = EXCLUDED.outline_level,
          sort_order = EXCLUDED.sort_order,
          name = EXCLUDED.name,
          duration_minutes = EXCLUDED.duration_minutes,
          start_at = EXCLUDED.start_at,
          finish_at = EXCLUDED.finish_at,
          is_milestone = EXCLUDED.is_milestone,
          is_summary = EXCLUDED.is_summary,
          calendar_id = EXCLUDED.calendar_id,
          constraint_type = EXCLUDED.constraint_type,
          constraint_date = EXCLUDED.constraint_date,
          deadline = EXCLUDED.deadline,
          percent_complete = EXCLUDED.percent_complete,
          actual_start = EXCLUDED.actual_start,
          actual_finish = EXCLUDED.actual_finish,
          remaining_minutes = EXCLUDED.remaining_minutes,
          is_critical = EXCLUDED.is_critical,
          total_float_min = EXCLUDED.total_float_min,
          free_float_min = EXCLUDED.free_float_min,
          early_start = EXCLUDED.early_start,
          early_finish = EXCLUDED.early_finish,
          late_start = EXCLUDED.late_start,
          late_finish = EXCLUDED.late_finish,
          notes = EXCLUDED.notes,
          custom_fields = EXCLUDED.custom_fields,
          area = EXCLUDED.area,
          trade = EXCLUDED.trade,
          zone = EXCLUDED.zone,
          building = EXCLUDED.building,
          level_floor = EXCLUDED.level_floor,
          work_package = EXCLUDED.work_package,
          responsible_company = EXCLUDED.responsible_company,
          is_long_lead = EXCLUDED.is_long_lead,
          is_permit_inspection = EXCLUDED.is_permit_inspection,
          weekend_work_override = EXCLUDED.weekend_work_override,
          sat_work_override = EXCLUDED.sat_work_override,
          sun_work_override = EXCLUDED.sun_work_override,
          archived_at = EXCLUDED.archived_at,
          updated_at = EXCLUDED.updated_at
      `,
      [
        task.task_uid,
        task.schedule_id,
        normalizeTenantId(task.tenant_id),
        task.project_id,
        Number(task.display_id),
        task.wbs ?? null,
        task.parent_id ?? null,
        Number(task.outline_level ?? 0),
        Number(task.sort_order ?? 0),
        task.name,
        Number(task.duration_minutes ?? 0),
        task.start_at ?? null,
        task.finish_at ?? null,
        Boolean(task.is_milestone),
        Boolean(task.is_summary),
        resolveCalendarId(task.calendar_id),
        task.constraint_type ?? "ASAP",
        task.constraint_date ?? null,
        task.deadline ?? null,
        Number(task.percent_complete ?? 0),
        task.actual_start ?? null,
        task.actual_finish ?? null,
        task.remaining_minutes ?? null,
        Boolean(task.is_critical),
        task.total_float_min ?? null,
        task.free_float_min ?? null,
        task.early_start ?? null,
        task.early_finish ?? null,
        task.late_start ?? null,
        task.late_finish ?? null,
        task.notes ?? null,
        stringifyJson(task.custom_fields ?? {}),
        task.area ?? null,
        task.trade ?? null,
        task.zone ?? null,
        task.building ?? null,
        task.level_floor ?? null,
        task.work_package ?? null,
        task.responsible_company ?? null,
        Boolean(task.is_long_lead),
        Boolean(task.is_permit_inspection),
        Boolean(task.weekend_work_override),
        Boolean(task.sat_work_override),
        Boolean(task.sun_work_override),
        task.archived_at ?? null,
        task.created_at ?? new Date().toISOString(),
        task.updated_at ?? task.created_at ?? new Date().toISOString(),
      ]
    );
  }

  for (const dep of dependencies) {
    await client.query(
      `
        INSERT INTO dependencies (
          id, schedule_id, tenant_id, project_id, predecessor_task_uid,
          successor_task_uid, link_type, lag_value, lag_unit, is_driving,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10,
          $11, $12
        )
        ON CONFLICT (id) DO UPDATE SET
          schedule_id = EXCLUDED.schedule_id,
          tenant_id = EXCLUDED.tenant_id,
          project_id = EXCLUDED.project_id,
          predecessor_task_uid = EXCLUDED.predecessor_task_uid,
          successor_task_uid = EXCLUDED.successor_task_uid,
          link_type = EXCLUDED.link_type,
          lag_value = EXCLUDED.lag_value,
          lag_unit = EXCLUDED.lag_unit,
          is_driving = EXCLUDED.is_driving,
          updated_at = EXCLUDED.updated_at
      `,
      [
        dep.id,
        dep.schedule_id,
        normalizeTenantId(dep.tenant_id),
        dep.project_id,
        dep.predecessor_task_uid,
        dep.successor_task_uid,
        dep.link_type ?? "FS",
        Number(dep.lag_value ?? 0),
        dep.lag_unit ?? "d",
        Boolean(dep.is_driving),
        dep.created_at ?? new Date().toISOString(),
        dep.updated_at ?? dep.created_at ?? new Date().toISOString(),
      ]
    );
  }

  for (const view of savedViews) {
    await client.query(
      `
        INSERT INTO schedule_views (
          id, schedule_id, tenant_id, name, is_default, columns, filters,
          sort_by, group_by, timescale, task_uids, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb,
          $8::jsonb, $9, $10, $11::jsonb, $12, $13
        )
        ON CONFLICT (id) DO UPDATE SET
          schedule_id = EXCLUDED.schedule_id,
          tenant_id = EXCLUDED.tenant_id,
          name = EXCLUDED.name,
          is_default = EXCLUDED.is_default,
          columns = EXCLUDED.columns,
          filters = EXCLUDED.filters,
          sort_by = EXCLUDED.sort_by,
          group_by = EXCLUDED.group_by,
          timescale = EXCLUDED.timescale,
          task_uids = EXCLUDED.task_uids,
          updated_at = EXCLUDED.updated_at
      `,
      [
        view.id,
        view.schedule_id,
        normalizeTenantId(view.tenant_id),
        view.name,
        Boolean(view.is_default),
        stringifyJson(view.columns ?? []),
        stringifyJson(view.filters ?? []),
        stringifyJson(view.sort_by ?? null),
        view.group_by ?? null,
        view.timescale ?? "week",
        stringifyJson(view.task_uids ?? null),
        view.created_at ?? new Date().toISOString(),
        view.updated_at ?? view.created_at ?? new Date().toISOString(),
      ]
    );
  }

  for (const baseline of baselines) {
    await client.query(
      `
        INSERT INTO schedule_baselines (
          baseline_id, schedule_id, tenant_id, project_id, name, captured_at, s3_key, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (baseline_id) DO UPDATE SET
          schedule_id = EXCLUDED.schedule_id,
          tenant_id = EXCLUDED.tenant_id,
          project_id = EXCLUDED.project_id,
          name = EXCLUDED.name,
          captured_at = EXCLUDED.captured_at,
          s3_key = EXCLUDED.s3_key
      `,
      [
        baseline.baseline_id,
        baseline.schedule_id,
        normalizeTenantId(baseline.tenant_id),
        baseline.project_id,
        baseline.name ?? "Primary Baseline",
        baseline.captured_at ?? new Date().toISOString(),
        baseline.s3_key ?? null,
        baseline.created_at ?? new Date().toISOString(),
      ]
    );
  }

  for (const baselineTask of baselineTasks) {
    await client.query(
      `
        INSERT INTO schedule_baseline_tasks (
          baseline_task_uid, baseline_id, task_uid, display_id, task_name,
          baseline_start, baseline_finish, baseline_duration_minutes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (baseline_task_uid) DO UPDATE SET
          baseline_id = EXCLUDED.baseline_id,
          task_uid = EXCLUDED.task_uid,
          display_id = EXCLUDED.display_id,
          task_name = EXCLUDED.task_name,
          baseline_start = EXCLUDED.baseline_start,
          baseline_finish = EXCLUDED.baseline_finish,
          baseline_duration_minutes = EXCLUDED.baseline_duration_minutes
      `,
      [
        baselineTask.baseline_task_uid,
        baselineTask.baseline_id,
        baselineTask.task_uid,
        Number(baselineTask.display_id ?? 0),
        baselineTask.task_name,
        baselineTask.baseline_start ?? null,
        baselineTask.baseline_finish ?? null,
        Number(baselineTask.baseline_duration_minutes ?? 0),
      ]
    );
  }

  for (const job of importJobs) {
    await client.query(
      `
        INSERT INTO schedule_import_jobs (
          id, schedule_id, tenant_id, project_id, status, progress, filename,
          file_key, content_type, mode, preview_rows, detected_fields, mapping,
          result, warnings, errors, created_at, updated_at, completed_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb,
          $14::jsonb, $15::jsonb, $16::jsonb, $17, $18, $19
        )
        ON CONFLICT (id) DO UPDATE SET
          schedule_id = EXCLUDED.schedule_id,
          tenant_id = EXCLUDED.tenant_id,
          project_id = EXCLUDED.project_id,
          status = EXCLUDED.status,
          progress = EXCLUDED.progress,
          filename = EXCLUDED.filename,
          file_key = EXCLUDED.file_key,
          content_type = EXCLUDED.content_type,
          mode = EXCLUDED.mode,
          preview_rows = EXCLUDED.preview_rows,
          detected_fields = EXCLUDED.detected_fields,
          mapping = EXCLUDED.mapping,
          result = EXCLUDED.result,
          warnings = EXCLUDED.warnings,
          errors = EXCLUDED.errors,
          updated_at = EXCLUDED.updated_at,
          completed_at = EXCLUDED.completed_at
      `,
      [
        job.id,
        job.schedule_id,
        normalizeTenantId(job.tenant_id),
        job.project_id,
        job.status ?? "queued",
        Number(job.progress ?? 0),
        job.filename,
        job.file_key ?? null,
        job.content_type ?? null,
        job.mode ?? "import",
        stringifyJson(job.preview_rows ?? []),
        stringifyJson(job.detected_fields ?? []),
        stringifyJson(job.mapping ?? {}),
        stringifyJson(job.result ?? {}),
        stringifyJson(job.warnings ?? []),
        stringifyJson(job.errors ?? []),
        job.created_at ?? new Date().toISOString(),
        job.updated_at ?? job.created_at ?? new Date().toISOString(),
        job.completed_at ?? null,
      ]
    );
  }

  for (const template of templates) {
    await client.query(
      `
        INSERT INTO schedule_templates (
          id, tenant_id, name, description, category, is_builtin,
          task_count, dependency_count, tasks, dependencies, calendar,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9::jsonb, $10::jsonb, $11::jsonb,
          $12, $13
        )
        ON CONFLICT (id) DO UPDATE SET
          tenant_id = EXCLUDED.tenant_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category = EXCLUDED.category,
          is_builtin = EXCLUDED.is_builtin,
          task_count = EXCLUDED.task_count,
          dependency_count = EXCLUDED.dependency_count,
          tasks = EXCLUDED.tasks,
          dependencies = EXCLUDED.dependencies,
          calendar = EXCLUDED.calendar,
          updated_at = EXCLUDED.updated_at
      `,
      [
        template.id,
        normalizeTenantId(template.tenant_id),
        template.name,
        template.description ?? "",
        template.category ?? "Custom",
        Boolean(template.is_builtin),
        Number(template.task_count ?? 0),
        Number(template.dependency_count ?? 0),
        stringifyJson(template.tasks ?? []),
        stringifyJson(template.dependencies ?? []),
        stringifyJson(template.calendar ?? null),
        template.created_at ?? new Date().toISOString(),
        template.updated_at ?? template.created_at ?? new Date().toISOString(),
      ]
    );
  }

  return {
    calendars: calendars.length,
    schedules: schedules.length,
    tasks: tasks.length,
    dependencies: dependencies.length,
    views: savedViews.length,
    baselines: baselines.length,
    baselineTasks: baselineTasks.length,
    importJobs: importJobs.length,
    templates: templates.length,
  };
}

function normalizeTenantId(tenantId: string | null | undefined) {
  return DEFAULT_TENANT_ID || tenantId || "11111111-1111-1111-1111-111111111111";
}

function stringifyJson(value: unknown) {
  return JSON.stringify(value ?? null);
}

function toDateOnly(value: string | null | undefined) {
  if (!value) return new Date().toISOString().slice(0, 10);
  if (value.length >= 10) return value.slice(0, 10);
  return value;
}

function zeroImportCounts() {
  return {
    calendars: 0,
    schedules: 0,
    tasks: 0,
    dependencies: 0,
    views: 0,
    baselines: 0,
    baselineTasks: 0,
    importJobs: 0,
    templates: 0,
  };
}
