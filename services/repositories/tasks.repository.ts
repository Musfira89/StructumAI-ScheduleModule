import { mutateData, nowIso, readData } from "@/hooks";
import type { Task, TaskCreate, TaskUpdate } from "@/types";
import { v4 as uuidv4 } from "uuid";

type CreateInput = TaskCreate & {
  display_id: number;
  sort_order: number;
  outline_level: number;
};

export const tasksRepository = {
  async findBySchedule(scheduleId: string): Promise<Task[]> {
    const data = await readData();
    return data.tasks
      .filter((task) => task.schedule_id === scheduleId && !task.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);
  },

  async findByUid(taskUid: string): Promise<Task | null> {
    const data = await readData();
    return data.tasks.find((task) => task.task_uid === taskUid && !task.archived_at) ?? null;
  },

  async findByDisplayId(scheduleId: string, displayId: number): Promise<Task | null> {
    const data = await readData();
    return (
      data.tasks.find(
        (task) =>
          task.schedule_id === scheduleId &&
          task.display_id === displayId &&
          !task.archived_at
      ) ?? null
    );
  },

  async getNextIds(scheduleId: string): Promise<{ displayId: number; sortOrder: number }> {
    const tasks = await this.findBySchedule(scheduleId);
    return {
      displayId: (tasks[tasks.length - 1]?.display_id ?? 0) + 1,
      sortOrder: (tasks[tasks.length - 1]?.sort_order ?? 0) + 1,
    };
  },

  async create(
    scheduleId: string,
    tenantId: string,
    projectId: string,
    input: CreateInput
  ): Promise<Task> {
    return mutateData(async (data) => {
      const now = nowIso();
      const durationMinutes = input.duration_minutes ?? (input.is_milestone ? 0 : 8 * 60);
      const task: Task = {
        task_uid: uuidv4(),
        schedule_id: scheduleId,
        tenant_id: tenantId,
        project_id: projectId,
        display_id: input.display_id,
        wbs: null,
        parent_id: input.parent_id ?? null,
        outline_level: input.outline_level,
        sort_order: input.sort_order,
        name: input.name,
        duration_minutes: durationMinutes,
        start_at: input.start_at ?? null,
        finish_at: null,
        is_milestone: Boolean(input.is_milestone),
        is_summary: false,
        calendar_id: input.calendar_id ?? null,
        constraint_type: input.constraint_type ?? (input.start_at ? "SNET" : "ASAP"),
        constraint_date: input.constraint_date ?? input.start_at ?? null,
        deadline: input.deadline ?? null,
        percent_complete: 0,
        actual_start: null,
        actual_finish: null,
        remaining_minutes: durationMinutes,
        is_critical: false,
        total_float_min: null,
        free_float_min: null,
        early_start: null,
        early_finish: null,
        late_start: null,
        late_finish: null,
        notes: input.notes ?? null,
        custom_fields: input.custom_fields ?? {},
        area: input.area ?? null,
        trade: input.trade ?? null,
        zone: input.zone ?? null,
        building: input.building ?? null,
        level_floor: input.level_floor ?? null,
        work_package: input.work_package ?? null,
        responsible_company: input.responsible_company ?? null,
        is_long_lead: Boolean(input.is_long_lead),
        is_permit_inspection: Boolean(input.is_permit_inspection),
        weekend_work_override: Boolean(input.weekend_work_override),
        sat_work_override: Boolean(input.sat_work_override),
        sun_work_override: Boolean(input.sun_work_override),
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      data.tasks.push(task);
      return task;
    });
  },

  async update(taskUid: string, patch: TaskUpdate & { outline_level?: number }): Promise<Task | null> {
    return mutateData(async (data) => {
      const task = data.tasks.find((entry) => entry.task_uid === taskUid && !entry.archived_at);
      if (!task) return null;

      // Use `key in patch` to distinguish "field was explicitly set to null"
      // from "field was not included in the patch at all".
      //
      // The previous pattern `patch.x ?? (patch.x === null ? null : undefined)`
      // was equivalent to just `patch.x` because null ?? ... never evaluates
      // the right-hand side — meaning null was always passed through, making
      // the guard completely redundant and the intent of clearing a nullable
      // field vs. not touching it impossible to express.
      const setIfPresent = <K extends keyof Task>(field: K) => {
        if (field in patch) task[field] = (patch as Partial<Task>)[field] as Task[K];
      };

      setIfPresent("name");
      setIfPresent("parent_id");
      setIfPresent("duration_minutes");
      setIfPresent("is_milestone");
      setIfPresent("start_at");
      setIfPresent("finish_at");
      setIfPresent("calendar_id");
      setIfPresent("constraint_type");
      setIfPresent("constraint_date");
      setIfPresent("deadline");
      setIfPresent("percent_complete");
      setIfPresent("actual_start");
      setIfPresent("actual_finish");
      setIfPresent("remaining_minutes");
      setIfPresent("notes");
      setIfPresent("area");
      setIfPresent("trade");
      setIfPresent("zone");
      setIfPresent("building");
      setIfPresent("level_floor");
      setIfPresent("work_package");
      setIfPresent("responsible_company");
      setIfPresent("is_long_lead");
      setIfPresent("is_permit_inspection");
      setIfPresent("weekend_work_override");
      setIfPresent("sat_work_override");
      setIfPresent("sun_work_override");

      if ("custom_fields" in patch) {
        task.custom_fields = patch.custom_fields ?? {};
      }
      if ("outline_level" in patch && patch.outline_level !== undefined) {
        task.outline_level = patch.outline_level;
      }
      task.updated_at = nowIso();
      return task;
    });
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
    await mutateData(async (data) => {
      const patchMap = new Map(patches.map((patch) => [patch.task_uid, patch]));
      for (const task of data.tasks) {
        const patch = patchMap.get(task.task_uid);
        if (!patch || task.archived_at) continue;
        task.start_at = patch.start_at;
        task.finish_at = patch.finish_at;
        task.early_start = patch.early_start;
        task.early_finish = patch.early_finish;
        task.late_start = patch.late_start;
        task.late_finish = patch.late_finish;
        task.total_float_min = patch.total_float_min;
        task.free_float_min = patch.free_float_min;
        task.duration_minutes = patch.duration_minutes;
        task.percent_complete = patch.percent_complete;
        task.is_summary = patch.is_summary;
        task.is_critical = patch.is_critical;
        task.updated_at = nowIso();
      }
    });
  },

  async bulkUpdateOrder(
    ops: { task_uid: string; sort_order: number; outline_level: number; parent_id: string | null }[]
  ): Promise<void> {
    await mutateData(async (data) => {
      const opMap = new Map(ops.map((op) => [op.task_uid, op]));
      for (const task of data.tasks) {
        const op = opMap.get(task.task_uid);
        if (!op || task.archived_at) continue;
        task.sort_order = op.sort_order;
        task.outline_level = op.outline_level;
        task.parent_id = op.parent_id;
        task.updated_at = nowIso();
      }
    });
  },

  async archive(taskUid: string): Promise<boolean> {
    return mutateData(async (data) => {
      const task = data.tasks.find((entry) => entry.task_uid === taskUid && !entry.archived_at);
      if (!task) return false;
      task.archived_at = nowIso();
      task.updated_at = task.archived_at;
      return true;
    });
  },

  async archiveSubtree(taskUid: string): Promise<string[]> {
    return mutateData(async (data) => {
      const taskMap = new Map(data.tasks.map((task) => [task.task_uid, task]));
      const archived: string[] = [];
      const visit = (uid: string) => {
        const task = taskMap.get(uid);
        if (!task || task.archived_at) return;
        task.archived_at = nowIso();
        task.updated_at = task.archived_at;
        archived.push(uid);
        for (const child of data.tasks) {
          if (child.parent_id === uid && !child.archived_at) {
            visit(child.task_uid);
          }
        }
      };
      visit(taskUid);
      return archived;
    });
  },

  async findChildren(taskUid: string): Promise<Task[]> {
    const data = await readData();
    return data.tasks
      .filter((task) => task.parent_id === taskUid && !task.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);
  },

  async findDescendantUids(taskUid: string): Promise<string[]> {
    const data = await readData();
    const descendants: string[] = [];
    const visit = (uid: string) => {
      for (const child of data.tasks) {
        if (child.parent_id === uid && !child.archived_at) {
          descendants.push(child.task_uid);
          visit(child.task_uid);
        }
      }
    };
    visit(taskUid);
    return descendants;
  },

  async shiftDescendantOutlineLevels(taskUid: string, delta: number): Promise<void> {
    if (!delta) return;
    await mutateData(async (data) => {
      const visit = (uid: string) => {
        for (const child of data.tasks) {
          if (child.parent_id === uid && !child.archived_at) {
            child.outline_level = Math.max(0, child.outline_level + delta);
            child.updated_at = nowIso();
            visit(child.task_uid);
          }
        }
      };
      visit(taskUid);
    });
  },

  async renumberDisplayIds(scheduleId: string): Promise<void> {
    await mutateData(async (data) => {
      const tasks = data.tasks
        .filter((task) => task.schedule_id === scheduleId && !task.archived_at)
        .sort((a, b) => a.sort_order - b.sort_order);
      tasks.forEach((task, index) => {
        task.display_id = index + 1;
      });
    });
  },
};
