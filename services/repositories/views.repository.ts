import type { SavedView, SavedViewCreate, SavedViewUpdate } from "@/types";
import { mapSavedView, queryDb } from "./repo-db";

export const viewsRepository = {
  async findBySchedule(tenantId: string, scheduleId: string): Promise<SavedView[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedule_views
        WHERE tenant_id = $1
          AND schedule_id = $2
        ORDER BY is_default DESC, name ASC
      `,
      [tenantId, scheduleId]
    );
    return rows.map(mapSavedView);
  },

  async findById(tenantId: string, scheduleId: string, viewId: string): Promise<SavedView | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedule_views
        WHERE id = $1
          AND tenant_id = $2
          AND schedule_id = $3
        LIMIT 1
      `,
      [viewId, tenantId, scheduleId]
    );
    return rows[0] ? mapSavedView(rows[0]) : null;
  },

  async create(tenantId: string, scheduleId: string, input: SavedViewCreate): Promise<SavedView> {
    const { rows } = await queryDb(
      `
        INSERT INTO schedule_views (
          schedule_id, tenant_id, name, is_default, columns, filters, sort_by,
          group_by, timescale, task_uids
        ) VALUES (
          $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10::jsonb
        )
        RETURNING *
      `,
      [
        scheduleId,
        tenantId,
        input.name,
        Boolean(input.is_default),
        JSON.stringify(input.columns ?? []),
        JSON.stringify(input.filters ?? []),
        JSON.stringify(input.sort_by ?? null),
        input.group_by ?? null,
        input.timescale ?? "week",
        JSON.stringify(input.task_uids ?? null),
      ]
    );
    return mapSavedView(rows[0]);
  },

  async update(viewId: string, patch: SavedViewUpdate): Promise<SavedView | null> {
    const fields: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown, caster = "") => {
      fields.push(`${column} = $${fields.length + 1}${caster}`);
      values.push(value);
    };

    if (patch.name !== undefined) set("name", patch.name);
    if (patch.is_default !== undefined) set("is_default", patch.is_default);
    if (patch.columns !== undefined) set("columns", JSON.stringify(patch.columns), "::jsonb");
    if (patch.filters !== undefined) set("filters", JSON.stringify(patch.filters), "::jsonb");
    if (patch.sort_by !== undefined) set("sort_by", JSON.stringify(patch.sort_by ?? null), "::jsonb");
    if (patch.group_by !== undefined) set("group_by", patch.group_by ?? null);
    if (patch.timescale !== undefined) set("timescale", patch.timescale);
    if (patch.task_uids !== undefined) set("task_uids", JSON.stringify(patch.task_uids ?? null), "::jsonb");

    if (fields.length === 0) {
      const { rows } = await queryDb(`SELECT * FROM schedule_views WHERE id = $1 LIMIT 1`, [viewId]);
      return rows[0] ? mapSavedView(rows[0]) : null;
    }

    const { rows } = await queryDb(
      `
        UPDATE schedule_views
        SET ${fields.join(", ")}
        WHERE id = $${fields.length + 1}
        RETURNING *
      `,
      [...values, viewId]
    );
    return rows[0] ? mapSavedView(rows[0]) : null;
  },

  async remove(viewId: string): Promise<boolean> {
    const { rowCount } = await queryDb(
      `
        DELETE FROM schedule_views
        WHERE id = $1
      `,
      [viewId]
    );
    return Boolean(rowCount);
  },
};
