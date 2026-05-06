import type { BaselineSnapshot, ScheduleBaseline, ScheduleBaselineTask } from "@/types";
import { mapBaseline, mapBaselineSnapshot, mapBaselineTask, queryDb, withTransaction } from "./repo-db";

export const baselinesRepository = {
  async findPrimary(scheduleId: string): Promise<BaselineSnapshot | null> {
    const baselineResult = await queryDb(
      `
        SELECT *
        FROM schedule_baselines
        WHERE schedule_id = $1
        ORDER BY captured_at DESC
        LIMIT 1
      `,
      [scheduleId]
    );
    if (!baselineResult.rows[0]) return null;

    const taskResult = await queryDb(
      `
        SELECT *
        FROM schedule_baseline_tasks
        WHERE baseline_id = $1
        ORDER BY display_id ASC
      `,
      [baselineResult.rows[0].baseline_id]
    );
    return mapBaselineSnapshot(baselineResult.rows[0], taskResult.rows);
  },

  async savePrimary(input: {
    scheduleId: string;
    tenantId: string;
    projectId: string;
    name: string;
  }): Promise<BaselineSnapshot> {
    return withTransaction(async (client) => {
      const prior = await client.query(
        `
          SELECT baseline_id
          FROM schedule_baselines
          WHERE schedule_id = $1
        `,
        [input.scheduleId]
      );
      if (prior.rows.length > 0) {
        await client.query(
          `
            DELETE FROM schedule_baselines
            WHERE schedule_id = $1
          `,
          [input.scheduleId]
        );
      }

      const baselineInsert = await client.query(
        `
          INSERT INTO schedule_baselines (
            schedule_id, tenant_id, project_id, name, captured_at, s3_key
          ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, NULL)
          RETURNING *
        `,
        [input.scheduleId, input.tenantId, input.projectId, input.name]
      );
      const baseline = mapBaseline(baselineInsert.rows[0]);

      const tasksResult = await client.query(
        `
          INSERT INTO schedule_baseline_tasks (
            baseline_id, task_uid, display_id, task_name,
            baseline_start, baseline_finish, baseline_duration_minutes
          )
          SELECT
            $1,
            task_uid,
            display_id,
            name,
            start_at,
            finish_at,
            duration_minutes
          FROM tasks
          WHERE schedule_id = $2
            AND archived_at IS NULL
          ORDER BY sort_order ASC
          RETURNING *
        `,
        [baseline.baseline_id, input.scheduleId]
      );

      return {
        baseline,
        tasks: tasksResult.rows.map(mapBaselineTask),
      };
    });
  },

  async updateS3Key(baselineId: string, s3Key: string): Promise<void> {
    await queryDb(
      `
        UPDATE schedule_baselines
        SET s3_key = $2
        WHERE baseline_id = $1
      `,
      [baselineId, s3Key]
    );
  },
};
