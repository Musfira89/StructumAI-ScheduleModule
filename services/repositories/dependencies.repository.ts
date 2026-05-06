import type { Dependency, DependencyCreate, DependencyUpdate } from "@/types";
import { mapDependency, queryDb } from "./repo-db";

export const dependenciesRepository = {
  async findBySchedule(scheduleId: string): Promise<Dependency[]> {
    const { rows } = await queryDb(
      `
        SELECT d.*
        FROM dependencies d
        INNER JOIN tasks pred
          ON pred.task_uid = d.predecessor_task_uid
         AND pred.archived_at IS NULL
        INNER JOIN tasks succ
          ON succ.task_uid = d.successor_task_uid
         AND succ.archived_at IS NULL
        WHERE d.schedule_id = $1
        ORDER BY d.created_at ASC
      `,
      [scheduleId]
    );
    return rows.map(mapDependency);
  },

  async findById(depId: string): Promise<Dependency | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM dependencies
        WHERE id = $1
        LIMIT 1
      `,
      [depId]
    );
    return rows[0] ? mapDependency(rows[0]) : null;
  },

  async findPredecessors(taskUid: string): Promise<Dependency[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM dependencies
        WHERE successor_task_uid = $1
        ORDER BY created_at ASC
      `,
      [taskUid]
    );
    return rows.map(mapDependency);
  },

  async findSuccessors(taskUid: string): Promise<Dependency[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM dependencies
        WHERE predecessor_task_uid = $1
        ORDER BY created_at ASC
      `,
      [taskUid]
    );
    return rows.map(mapDependency);
  },

  async create(
    scheduleId: string,
    tenantId: string,
    projectId: string,
    input: DependencyCreate
  ): Promise<Dependency> {
    const { rows } = await queryDb(
      `
        INSERT INTO dependencies (
          schedule_id, tenant_id, project_id, predecessor_task_uid,
          successor_task_uid, link_type, lag_value, lag_unit, is_driving
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false)
        RETURNING *
      `,
      [
        scheduleId,
        tenantId,
        projectId,
        input.predecessor_task_uid,
        input.successor_task_uid,
        input.link_type ?? "FS",
        input.lag_value ?? 0,
        input.lag_unit ?? "d",
      ]
    );
    return mapDependency(rows[0]);
  },

  async update(depId: string, patch: DependencyUpdate): Promise<Dependency | null> {
    const fields: string[] = [];
    const values: unknown[] = [];
    if (patch.link_type !== undefined) {
      fields.push(`link_type = $${fields.length + 1}`);
      values.push(patch.link_type);
    }
    if (patch.lag_value !== undefined) {
      fields.push(`lag_value = $${fields.length + 1}`);
      values.push(patch.lag_value);
    }
    if (patch.lag_unit !== undefined) {
      fields.push(`lag_unit = $${fields.length + 1}`);
      values.push(patch.lag_unit);
    }
    if (fields.length === 0) {
      return this.findById(depId);
    }
    const { rows } = await queryDb(
      `
        UPDATE dependencies
        SET ${fields.join(", ")}
        WHERE id = $${fields.length + 1}
        RETURNING *
      `,
      [...values, depId]
    );
    return rows[0] ? mapDependency(rows[0]) : null;
  },

  async delete(depId: string): Promise<boolean> {
    const { rowCount } = await queryDb(
      `
        DELETE FROM dependencies
        WHERE id = $1
      `,
      [depId]
    );
    return Boolean(rowCount);
  },

  async deleteByTask(taskUid: string): Promise<number> {
    const { rowCount } = await queryDb(
      `
        DELETE FROM dependencies
        WHERE predecessor_task_uid = $1
           OR successor_task_uid = $1
      `,
      [taskUid]
    );
    return rowCount ?? 0;
  },

  async deleteByTasks(taskUids: string[]): Promise<number> {
    if (taskUids.length === 0) return 0;
    const { rowCount } = await queryDb(
      `
        DELETE FROM dependencies
        WHERE predecessor_task_uid = ANY($1::uuid[])
           OR successor_task_uid = ANY($1::uuid[])
      `,
      [taskUids]
    );
    return rowCount ?? 0;
  },

  async bulkUpdateDriving(updates: { id: string; is_driving: boolean }[]): Promise<void> {
    if (updates.length === 0) return;
    await queryDb(
      `
        UPDATE dependencies AS d
        SET is_driving = patch.is_driving
        FROM jsonb_to_recordset($1::jsonb) AS patch(
          id uuid,
          is_driving boolean
        )
        WHERE d.id = patch.id
      `,
      [JSON.stringify(updates)]
    );
  },
};
