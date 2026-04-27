import { mutateData, nowIso, readData } from "@/hooks";
import type { BaselineSnapshot, ScheduleBaseline, ScheduleBaselineTask } from "@/types";
import { v4 as uuidv4 } from "uuid";

export const baselinesRepository = {
  async findPrimary(scheduleId: string): Promise<BaselineSnapshot | null> {
    const data = await readData();
    const baseline = data.baselines.find((entry) => entry.schedule_id === scheduleId) ?? null;
    if (!baseline) return null;
    const tasks = data.baselineTasks
      .filter((entry) => entry.baseline_id === baseline.baseline_id)
      .sort((a, b) => a.display_id - b.display_id);
    return { baseline, tasks };
  },

  async savePrimary(input: {
    scheduleId: string;
    tenantId: string;
    projectId: string;
    name: string;
  }): Promise<BaselineSnapshot> {
    return mutateData(async (data) => {
      const now = nowIso();
      data.baselines = data.baselines.filter((entry) => entry.schedule_id !== input.scheduleId);
      data.baselineTasks = data.baselineTasks.filter((entry) => {
        const baseline = data.baselines.find((item) => item.baseline_id === entry.baseline_id);
        return Boolean(baseline);
      });

      const baseline: ScheduleBaseline = {
        baseline_id: uuidv4(),
        schedule_id: input.scheduleId,
        tenant_id: input.tenantId,
        project_id: input.projectId,
        name: input.name,
        captured_at: now,
        s3_key: null,
        created_at: now,
      };

      const tasks = data.tasks
        .filter((task) => task.schedule_id === input.scheduleId && !task.archived_at)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map<ScheduleBaselineTask>((task) => ({
          baseline_task_uid: uuidv4(),
          baseline_id: baseline.baseline_id,
          task_uid: task.task_uid,
          display_id: task.display_id,
          task_name: task.name,
          baseline_start: task.start_at,
          baseline_finish: task.finish_at,
          baseline_duration_minutes: task.duration_minutes,
        }));

      data.baselines.push(baseline);
      data.baselineTasks = data.baselineTasks
        .filter((entry) => entry.baseline_id !== baseline.baseline_id)
        .concat(tasks);

      return { baseline, tasks };
    });
  },

  async updateS3Key(baselineId: string, s3Key: string): Promise<void> {
    await mutateData(async (data) => {
      const baseline = data.baselines.find((entry) => entry.baseline_id === baselineId);
      if (baseline) {
        baseline.s3_key = s3Key;
      }
    });
  },
};
