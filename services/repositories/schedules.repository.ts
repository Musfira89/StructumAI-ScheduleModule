import type { Schedule, ScheduleCreate, ScheduleUpdate } from "@/types";
import { mapSchedule, queryDb } from "./repo-db";

export const schedulesRepository = {
  async findByProject(tenantId: string, projectId: string): Promise<Schedule[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedules
        WHERE tenant_id = $1
          AND project_id = $2
          AND archived_at IS NULL
        ORDER BY created_at ASC
      `,
      [tenantId, projectId]
    );
    return rows.map(mapSchedule);
  },

  async findById(scheduleId: string): Promise<Schedule | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedules
        WHERE id = $1
          AND archived_at IS NULL
        LIMIT 1
      `,
      [scheduleId]
    );
    return rows[0] ? mapSchedule(rows[0]) : null;
  },

  async findByProjectAndId(
    tenantId: string,
    projectId: string,
    scheduleId: string
  ): Promise<Schedule | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedules
        WHERE id = $1
          AND tenant_id = $2
          AND project_id = $3
          AND archived_at IS NULL
        LIMIT 1
      `,
      [scheduleId, tenantId, projectId]
    );
    return rows[0] ? mapSchedule(rows[0]) : null;
  },

  async create(tenantId: string, projectId: string, input: ScheduleCreate): Promise<Schedule> {
    const { rows } = await queryDb(
      `
        INSERT INTO schedules (
          tenant_id, project_id, name, project_start_date, timezone,
          default_calendar_id, critical_threshold, view_state
        ) VALUES ($1, $2, $3, $4::date, $5, $6, 0, $7::jsonb)
        RETURNING *
      `,
      [
        tenantId,
        projectId,
        input.name.trim() || "New Schedule",
        input.project_start_date,
        input.timezone ?? "UTC",
        input.default_calendar_id ?? null,
        JSON.stringify({ hidden_builtin_views: [] }),
      ]
    );
    return mapSchedule(rows[0]);
  },

  async update(scheduleId: string, patch: ScheduleUpdate): Promise<Schedule | null> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (patch.name !== undefined) {
      fields.push(`name = $${fields.length + 1}`);
      values.push(patch.name);
    }
    if (patch.project_start_date !== undefined) {
      fields.push(`project_start_date = $${fields.length + 1}::date`);
      values.push(patch.project_start_date);
    }
    if (patch.timezone !== undefined) {
      fields.push(`timezone = $${fields.length + 1}`);
      values.push(patch.timezone);
    }
    if (patch.default_calendar_id !== undefined) {
      fields.push(`default_calendar_id = $${fields.length + 1}`);
      values.push(patch.default_calendar_id ?? null);
    }
    if (patch.critical_threshold !== undefined) {
      fields.push(`critical_threshold = $${fields.length + 1}`);
      values.push(patch.critical_threshold);
    }
    if (patch.view_state !== undefined) {
      fields.push(`view_state = $${fields.length + 1}::jsonb`);
      values.push(JSON.stringify(patch.view_state ?? {}));
    }

    if (fields.length === 0) {
      return this.findById(scheduleId);
    }

    const { rows } = await queryDb(
      `
        UPDATE schedules
        SET ${fields.join(", ")}
        WHERE id = $${fields.length + 1}
          AND archived_at IS NULL
        RETURNING *
      `,
      [...values, scheduleId]
    );
    return rows[0] ? mapSchedule(rows[0]) : null;
  },

  async archive(scheduleId: string): Promise<boolean> {
    const { rowCount } = await queryDb(
      `
        UPDATE schedules
        SET archived_at = CURRENT_TIMESTAMP
        WHERE id = $1
          AND archived_at IS NULL
      `,
      [scheduleId]
    );
    return Boolean(rowCount);
  },

  async archiveByProject(
    tenantId: string,
    projectId: string
  ): Promise<{ deleted_count: number; deleted_ids: string[] }> {
    const { rows } = await queryDb<{ id: string }>(
      `
        UPDATE schedules
        SET archived_at = CURRENT_TIMESTAMP
        WHERE tenant_id = $1
          AND project_id = $2
          AND archived_at IS NULL
        RETURNING id
      `,
      [tenantId, projectId]
    );
    return {
      deleted_count: rows.length,
      deleted_ids: rows.map((row) => row.id),
    };
  },
};
