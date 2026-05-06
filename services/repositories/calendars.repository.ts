import { defaultWorkweek } from "@/hooks";
import type { Calendar, CalendarCreate, CalendarUpdate } from "@/types";
import { mapCalendar, queryDb, withTransaction } from "./repo-db";

export const calendarsRepository = {
  async findByProject(tenantId: string, projectId: string): Promise<Calendar[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM calendars
        WHERE tenant_id = $1
          AND project_id = $2
          AND archived_at IS NULL
        ORDER BY is_default DESC, name ASC
      `,
      [tenantId, projectId]
    );
    return rows.map(mapCalendar);
  },

  async findById(calendarId: string): Promise<Calendar | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM calendars
        WHERE id = $1
          AND archived_at IS NULL
        LIMIT 1
      `,
      [calendarId]
    );
    return rows[0] ? mapCalendar(rows[0]) : null;
  },

  async findByProjectAndId(
    tenantId: string,
    projectId: string,
    calendarId: string
  ): Promise<Calendar | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM calendars
        WHERE id = $1
          AND tenant_id = $2
          AND project_id = $3
          AND archived_at IS NULL
        LIMIT 1
      `,
      [calendarId, tenantId, projectId]
    );
    return rows[0] ? mapCalendar(rows[0]) : null;
  },

  async findDefault(tenantId: string, projectId: string): Promise<Calendar | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM calendars
        WHERE tenant_id = $1
          AND project_id = $2
          AND archived_at IS NULL
          AND is_default = true
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [tenantId, projectId]
    );
    return rows[0] ? mapCalendar(rows[0]) : null;
  },

  async create(tenantId: string, projectId: string, input: CalendarCreate): Promise<Calendar> {
    return withTransaction(async (client) => {
      if (input.is_default) {
        await client.query(
          `
            UPDATE calendars
            SET is_default = false
            WHERE tenant_id = $1
              AND project_id = $2
              AND archived_at IS NULL
          `,
          [tenantId, projectId]
        );
      }

      const { rows } = await client.query(
        `
          INSERT INTO calendars (
            tenant_id, project_id, name, is_default, workweek, holidays, exceptions,
            hours_per_day, timezone, allow_weekend_work
          ) VALUES (
            $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10
          )
          RETURNING *
        `,
        [
          tenantId,
          projectId,
          input.name.trim() || "Custom",
          Boolean(input.is_default),
          JSON.stringify(input.workweek ?? defaultWorkweek()),
          JSON.stringify(input.holidays ?? []),
          JSON.stringify(input.exceptions ?? []),
          input.hours_per_day ?? 8,
          input.timezone ?? "UTC",
          Boolean(input.allow_weekend_work),
        ]
      );
      return mapCalendar(rows[0]);
    });
  },

  async update(calendarId: string, patch: CalendarUpdate): Promise<Calendar | null> {
    return withTransaction(async (client) => {
      const existingResult = await client.query(
        `
          SELECT *
          FROM calendars
          WHERE id = $1
            AND archived_at IS NULL
          LIMIT 1
        `,
        [calendarId]
      );
      if (!existingResult.rows[0]) return null;
      const existing = mapCalendar(existingResult.rows[0]);

      if (patch.is_default) {
        await client.query(
          `
            UPDATE calendars
            SET is_default = false
            WHERE tenant_id = $1
              AND project_id = $2
              AND archived_at IS NULL
          `,
          [existing.tenant_id, existing.project_id]
        );
      }

      const fields: string[] = [];
      const values: unknown[] = [];
      const set = (column: string, value: unknown, caster = "") => {
        fields.push(`${column} = $${fields.length + 1}${caster}`);
        values.push(value);
      };

      if (patch.name !== undefined) set("name", patch.name);
      if (patch.is_default !== undefined) set("is_default", patch.is_default);
      if (patch.workweek !== undefined) set("workweek", JSON.stringify(patch.workweek), "::jsonb");
      if (patch.holidays !== undefined) set("holidays", JSON.stringify(patch.holidays), "::jsonb");
      if (patch.exceptions !== undefined) set("exceptions", JSON.stringify(patch.exceptions), "::jsonb");
      if (patch.hours_per_day !== undefined) set("hours_per_day", patch.hours_per_day);
      if (patch.timezone !== undefined) set("timezone", patch.timezone);
      if (patch.allow_weekend_work !== undefined) {
        set("allow_weekend_work", patch.allow_weekend_work);
      }

      if (fields.length === 0) return existing;

      const { rows } = await client.query(
        `
          UPDATE calendars
          SET ${fields.join(", ")}
          WHERE id = $${fields.length + 1}
            AND archived_at IS NULL
          RETURNING *
        `,
        [...values, calendarId]
      );
      return rows[0] ? mapCalendar(rows[0]) : null;
    });
  },

  async archive(calendarId: string): Promise<boolean> {
    const { rowCount } = await queryDb(
      `
        UPDATE calendars
        SET archived_at = CURRENT_TIMESTAMP
        WHERE id = $1
          AND archived_at IS NULL
      `,
      [calendarId]
    );
    return Boolean(rowCount);
  },

  async createDefaultStandard(tenantId: string, projectId: string): Promise<Calendar> {
    return this.create(tenantId, projectId, {
      name: "Standard",
      is_default: true,
      workweek: defaultWorkweek(),
      hours_per_day: 8,
      timezone: "UTC",
      holidays: [],
      exceptions: [],
      allow_weekend_work: false,
    });
  },
};
