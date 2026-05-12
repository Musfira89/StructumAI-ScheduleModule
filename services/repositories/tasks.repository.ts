import type { Task, TaskCreate, TaskUpdate } from "@/types";
import { mapTask, queryDb, withTransaction } from "./repo-db";

type CreateInput = TaskCreate & {
  display_id: number;
  sort_order: number;
  outline_level: number;
};

export const tasksRepository = {
  async findBySchedule(scheduleId: string): Promise<Task[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM tasks
        WHERE schedule_id = $1
          AND archived_at IS NULL
        ORDER BY sort_order ASC
      `,
      [scheduleId]
    );
    return rows.map(mapTask);
  },

  async findByUid(taskUid: string): Promise<Task | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM tasks
        WHERE task_uid = $1
          AND archived_at IS NULL
        LIMIT 1
      `,
      [taskUid]
    );
    return rows[0] ? mapTask(rows[0]) : null;
  },

  async findByDisplayId(scheduleId: string, displayId: number): Promise<Task | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM tasks
        WHERE schedule_id = $1
          AND display_id = $2
          AND archived_at IS NULL
        LIMIT 1
      `,
      [scheduleId, displayId]
    );
    return rows[0] ? mapTask(rows[0]) : null;
  },

  async getNextIds(scheduleId: string): Promise<{ displayId: number; sortOrder: number }> {
    const { rows } = await queryDb<{ next_display_id: number; next_sort_order: number }>(
      `
        SELECT
          COALESCE(MAX(display_id), 0) + 1 AS next_display_id,
          COALESCE(MAX(sort_order), 0) + 1 AS next_sort_order
        FROM tasks
        WHERE schedule_id = $1
          AND archived_at IS NULL
      `,
      [scheduleId]
    );
    return {
      displayId: Number(rows[0]?.next_display_id ?? 1),
      sortOrder: Number(rows[0]?.next_sort_order ?? 1),
    };
  },

  async create(
    scheduleId: string,
    tenantId: string,
    projectId: string,
    input: CreateInput
  ): Promise<Task> {
    const durationMinutes = input.duration_minutes ?? (input.is_milestone ? 0 : 8 * 60);
    const { rows } = await queryDb(
      `
        INSERT INTO tasks (
          schedule_id, tenant_id, project_id, display_id, wbs, parent_id,
          outline_level, sort_order, name, duration_minutes, start_at, finish_at,
          is_milestone, is_summary, calendar_id, constraint_type, constraint_date,
          deadline, percent_complete, actual_start, actual_finish, remaining_minutes,
          is_critical, total_float_min, free_float_min, early_start, early_finish,
          late_start, late_finish, notes, custom_fields, area, trade, zone, building,
          level_floor, work_package, responsible_company, is_long_lead,
          is_permit_inspection, weekend_work_override, sat_work_override, sun_work_override
        ) VALUES (
          $1, $2, $3, $4, NULL, $5,
          $6, $7, $8, $9, $10, NULL,
          $11, false, $12, $13, $14,
          $15, 0, NULL, NULL, $16,
          false, NULL, NULL, NULL, NULL,
          NULL, NULL, $17, $18::jsonb, $19, $20, $21, $22,
          $23, $24, $25, $26,
          $27, $28, $29, $30
        )
        RETURNING *
      `,
      [
        scheduleId,
        tenantId,
        projectId,
        input.display_id,
        input.parent_id ?? null,
        input.outline_level,
        input.sort_order,
        input.name,
        durationMinutes,
        input.start_at ?? null,
        Boolean(input.is_milestone),
        input.calendar_id ?? null,
        input.constraint_type ?? (input.start_at ? "SNET" : "ASAP"),
        input.constraint_date ?? input.start_at ?? null,
        input.deadline ?? null,
        durationMinutes,
        input.notes ?? null,
        JSON.stringify(input.custom_fields ?? {}),
        input.area ?? null,
        input.trade ?? null,
        input.zone ?? null,
        input.building ?? null,
        input.level_floor ?? null,
        input.work_package ?? null,
        input.responsible_company ?? null,
        Boolean(input.is_long_lead),
        Boolean(input.is_permit_inspection),
        Boolean(input.weekend_work_override),
        Boolean(input.sat_work_override),
        Boolean(input.sun_work_override),
      ]
    );
    return mapTask(rows[0]);
  },

  async update(taskUid: string, patch: TaskUpdate & { outline_level?: number }): Promise<Task | null> {
    const fields: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown, caster = "") => {
      fields.push(`${column} = $${fields.length + 1}${caster}`);
      values.push(value);
    };

    if ("name" in patch) set("name", patch.name);
    if ("parent_id" in patch) set("parent_id", patch.parent_id ?? null);
    if ("duration_minutes" in patch) set("duration_minutes", patch.duration_minutes);
    if ("is_milestone" in patch) set("is_milestone", patch.is_milestone);
    if ("start_at" in patch) set("start_at", patch.start_at ?? null);
    if ("finish_at" in patch) set("finish_at", patch.finish_at ?? null);
    if ("calendar_id" in patch) set("calendar_id", patch.calendar_id ?? null);
    if ("constraint_type" in patch) set("constraint_type", patch.constraint_type);
    if ("constraint_date" in patch) set("constraint_date", patch.constraint_date ?? null);
    if ("deadline" in patch) set("deadline", patch.deadline ?? null);
    if ("percent_complete" in patch) set("percent_complete", patch.percent_complete);
    if ("actual_start" in patch) set("actual_start", patch.actual_start ?? null);
    if ("actual_finish" in patch) set("actual_finish", patch.actual_finish ?? null);
    if ("remaining_minutes" in patch) set("remaining_minutes", patch.remaining_minutes ?? null);
    if ("notes" in patch) set("notes", patch.notes ?? null);
    if ("custom_fields" in patch) set("custom_fields", JSON.stringify(patch.custom_fields ?? {}), "::jsonb");
    if ("area" in patch) set("area", patch.area ?? null);
    if ("trade" in patch) set("trade", patch.trade ?? null);
    if ("zone" in patch) set("zone", patch.zone ?? null);
    if ("building" in patch) set("building", patch.building ?? null);
    if ("level_floor" in patch) set("level_floor", patch.level_floor ?? null);
    if ("work_package" in patch) set("work_package", patch.work_package ?? null);
    if ("responsible_company" in patch) set("responsible_company", patch.responsible_company ?? null);
    if ("is_long_lead" in patch) set("is_long_lead", patch.is_long_lead);
    if ("is_permit_inspection" in patch) set("is_permit_inspection", patch.is_permit_inspection);
    if ("weekend_work_override" in patch) set("weekend_work_override", patch.weekend_work_override);
    if ("sat_work_override" in patch) set("sat_work_override", patch.sat_work_override);
    if ("sun_work_override" in patch) set("sun_work_override", patch.sun_work_override);
    if ("outline_level" in patch && patch.outline_level !== undefined) {
      set("outline_level", patch.outline_level);
    }

    if (fields.length === 0) {
      return this.findByUid(taskUid);
    }

    const { rows } = await queryDb(
      `
        UPDATE tasks
        SET ${fields.join(", ")}
        WHERE task_uid = $${fields.length + 1}
          AND archived_at IS NULL
        RETURNING *
      `,
      [...values, taskUid]
    );
    return rows[0] ? mapTask(rows[0]) : null;
  },

  async bulkMoveStartDates(
    scheduleId: string,
    moves: { task_uid: string; start_at: string }[]
  ): Promise<Task[]> {
    if (moves.length === 0) return [];
    const { rows } = await queryDb(
      `
        UPDATE tasks AS t
        SET
          start_at = p.start_at::timestamptz,
          constraint_type = 'SNET',
          constraint_date = p.start_at::timestamptz,
          updated_at = CURRENT_TIMESTAMP
        FROM jsonb_to_recordset($1::jsonb) AS p(
          task_uid uuid,
          start_at text
        )
        WHERE t.task_uid = p.task_uid
          AND t.schedule_id = $2
          AND t.archived_at IS NULL
        RETURNING t.*
      `,
      [JSON.stringify(moves), scheduleId]
    );
    return rows.map(mapTask);
  },

  async bulkUpdateEngineFields(
    patches: {
      task_uid: string;
      start_at: string | null;
      finish_at: string | null;
      early_start: string | null;
      early_finish: string | null;
      late_start: string | null;
      late_finish: string | null;
      total_float_min: number | null;
      free_float_min: number | null;
      duration_minutes: number;
      percent_complete: number;
      is_summary: boolean;
      is_critical: boolean;
    }[]
  ): Promise<void> {
    if (patches.length === 0) return;
    await queryDb(
      `
        UPDATE tasks AS t
        SET
          start_at = p.start_at::timestamptz,
          finish_at = p.finish_at::timestamptz,
          early_start = p.early_start::timestamptz,
          early_finish = p.early_finish::timestamptz,
          late_start = p.late_start::timestamptz,
          late_finish = p.late_finish::timestamptz,
          total_float_min = p.total_float_min,
          free_float_min = p.free_float_min,
          duration_minutes = p.duration_minutes,
          percent_complete = p.percent_complete,
          is_summary = p.is_summary,
          is_critical = p.is_critical
        FROM jsonb_to_recordset($1::jsonb) AS p(
          task_uid uuid,
          start_at text,
          finish_at text,
          early_start text,
          early_finish text,
          late_start text,
          late_finish text,
          total_float_min integer,
          free_float_min integer,
          duration_minutes integer,
          percent_complete numeric,
          is_summary boolean,
          is_critical boolean
        )
        WHERE t.task_uid = p.task_uid
      `,
      [JSON.stringify(patches)]
    );
  },

  async bulkUpdateOrder(
    ops: { task_uid: string; sort_order: number; outline_level: number; parent_id: string | null }[]
  ): Promise<void> {
    if (ops.length === 0) return;
    await queryDb(
      `
        UPDATE tasks AS t
        SET
          sort_order = p.sort_order,
          outline_level = p.outline_level,
          parent_id = p.parent_id::uuid
        FROM jsonb_to_recordset($1::jsonb) AS p(
          task_uid uuid,
          sort_order double precision,
          outline_level integer,
          parent_id text
        )
        WHERE t.task_uid = p.task_uid
      `,
      [JSON.stringify(ops)]
    );
  },

  async archive(taskUid: string): Promise<boolean> {
    const { rowCount } = await queryDb(
      `
        UPDATE tasks
        SET archived_at = CURRENT_TIMESTAMP
        WHERE task_uid = $1
          AND archived_at IS NULL
      `,
      [taskUid]
    );
    return Boolean(rowCount);
  },

  async archiveSubtree(taskUid: string): Promise<string[]> {
    const { rows } = await queryDb<{ task_uid: string }>(
      `
        WITH RECURSIVE subtree AS (
          SELECT task_uid
          FROM tasks
          WHERE task_uid = $1
            AND archived_at IS NULL
          UNION ALL
          SELECT child.task_uid
          FROM tasks child
          INNER JOIN subtree parent ON child.parent_id = parent.task_uid
          WHERE child.archived_at IS NULL
        )
        UPDATE tasks
        SET archived_at = CURRENT_TIMESTAMP
        WHERE task_uid IN (SELECT task_uid FROM subtree)
        RETURNING task_uid
      `,
      [taskUid]
    );
    return rows.map((row) => row.task_uid);
  },

  async findChildren(taskUid: string): Promise<Task[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM tasks
        WHERE parent_id = $1
          AND archived_at IS NULL
        ORDER BY sort_order ASC
      `,
      [taskUid]
    );
    return rows.map(mapTask);
  },

  async findDescendantUids(taskUid: string): Promise<string[]> {
    const { rows } = await queryDb<{ task_uid: string }>(
      `
        WITH RECURSIVE subtree AS (
          SELECT task_uid
          FROM tasks
          WHERE parent_id = $1
            AND archived_at IS NULL
          UNION ALL
          SELECT child.task_uid
          FROM tasks child
          INNER JOIN subtree parent ON child.parent_id = parent.task_uid
          WHERE child.archived_at IS NULL
        )
        SELECT task_uid
        FROM subtree
      `,
      [taskUid]
    );
    return rows.map((row) => row.task_uid);
  },

  async shiftDescendantOutlineLevels(taskUid: string, delta: number): Promise<void> {
    if (!delta) return;
    await queryDb(
      `
        WITH RECURSIVE subtree AS (
          SELECT task_uid
          FROM tasks
          WHERE parent_id = $1
            AND archived_at IS NULL
          UNION ALL
          SELECT child.task_uid
          FROM tasks child
          INNER JOIN subtree parent ON child.parent_id = parent.task_uid
          WHERE child.archived_at IS NULL
        )
        UPDATE tasks
        SET outline_level = GREATEST(0, outline_level + $2)
        WHERE task_uid IN (SELECT task_uid FROM subtree)
      `,
      [taskUid, delta]
    );
  },

  async renumberDisplayIds(scheduleId: string): Promise<void> {
    await withTransaction(async (client) => {
      await client.query(
        `
          WITH ordered AS (
            SELECT
              task_uid,
              ROW_NUMBER() OVER (ORDER BY sort_order ASC) AS next_display_id
            FROM tasks
            WHERE schedule_id = $1
              AND archived_at IS NULL
          )
          UPDATE tasks AS t
          SET display_id = -ordered.next_display_id
          FROM ordered
          WHERE t.task_uid = ordered.task_uid
        `,
        [scheduleId]
      );

      await client.query(
        `
          WITH ordered AS (
            SELECT
              task_uid,
              ROW_NUMBER() OVER (ORDER BY sort_order ASC) AS next_display_id
            FROM tasks
            WHERE schedule_id = $1
              AND archived_at IS NULL
          )
          UPDATE tasks AS t
          SET display_id = ordered.next_display_id
          FROM ordered
          WHERE t.task_uid = ordered.task_uid
        `,
        [scheduleId]
      );
    });
  },
};
