import { mutateData, nowIso, readData } from "@/hooks";
import type { Dependency, DependencyCreate, DependencyUpdate } from "@/types";
import { v4 as uuidv4 } from "uuid";

export const dependenciesRepository = {
  async findBySchedule(scheduleId: string): Promise<Dependency[]> {
    const data = await readData();
    const activeTasks = new Set(
      data.tasks.filter((task) => !task.archived_at).map((task) => task.task_uid)
    );
    return data.dependencies
      .filter(
        (dep) =>
          dep.schedule_id === scheduleId &&
          activeTasks.has(dep.predecessor_task_uid) &&
          activeTasks.has(dep.successor_task_uid)
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  },

  async findById(depId: string): Promise<Dependency | null> {
    const data = await readData();
    return data.dependencies.find((dep) => dep.id === depId) ?? null;
  },

  async findPredecessors(taskUid: string): Promise<Dependency[]> {
    const data = await readData();
    return data.dependencies.filter((dep) => dep.successor_task_uid === taskUid);
  },

  async findSuccessors(taskUid: string): Promise<Dependency[]> {
    const data = await readData();
    return data.dependencies.filter((dep) => dep.predecessor_task_uid === taskUid);
  },

  async create(
    scheduleId: string,
    tenantId: string,
    projectId: string,
    input: DependencyCreate
  ): Promise<Dependency> {
    return mutateData(async (data) => {
      const now = nowIso();
      const dependency: Dependency = {
        id: uuidv4(),
        schedule_id: scheduleId,
        tenant_id: tenantId,
        project_id: projectId,
        predecessor_task_uid: input.predecessor_task_uid,
        successor_task_uid: input.successor_task_uid,
        link_type: input.link_type ?? "FS",
        lag_value: input.lag_value ?? 0,
        lag_unit: input.lag_unit ?? "d",
        is_driving: false,
        created_at: now,
        updated_at: now,
      };
      data.dependencies.push(dependency);
      return dependency;
    });
  },

  async update(depId: string, patch: DependencyUpdate): Promise<Dependency | null> {
    return mutateData(async (data) => {
      const dep = data.dependencies.find((entry) => entry.id === depId);
      if (!dep) return null;
      if (patch.link_type !== undefined) dep.link_type = patch.link_type;
      if (patch.lag_value !== undefined) dep.lag_value = patch.lag_value;
      if (patch.lag_unit !== undefined) dep.lag_unit = patch.lag_unit;
      dep.updated_at = nowIso();
      return dep;
    });
  },

  async delete(depId: string): Promise<boolean> {
    return mutateData(async (data) => {
      const index = data.dependencies.findIndex((entry) => entry.id === depId);
      if (index < 0) return false;
      data.dependencies.splice(index, 1);
      return true;
    });
  },

  async deleteByTask(taskUid: string): Promise<number> {
    return mutateData(async (data) => {
      const before = data.dependencies.length;
      data.dependencies = data.dependencies.filter(
        (dep) => dep.predecessor_task_uid !== taskUid && dep.successor_task_uid !== taskUid
      );
      return before - data.dependencies.length;
    });
  },

  async deleteByTasks(taskUids: string[]): Promise<number> {
    const set = new Set(taskUids);
    return mutateData(async (data) => {
      const before = data.dependencies.length;
      data.dependencies = data.dependencies.filter(
        (dep) => !set.has(dep.predecessor_task_uid) && !set.has(dep.successor_task_uid)
      );
      return before - data.dependencies.length;
    });
  },

  async bulkUpdateDriving(updates: { id: string; is_driving: boolean }[]): Promise<void> {
    await mutateData(async (data) => {
      const updateMap = new Map(updates.map((update) => [update.id, update.is_driving]));
      for (const dep of data.dependencies) {
        if (updateMap.has(dep.id)) {
          dep.is_driving = Boolean(updateMap.get(dep.id));
          dep.updated_at = nowIso();
        }
      }
    });
  },
};
