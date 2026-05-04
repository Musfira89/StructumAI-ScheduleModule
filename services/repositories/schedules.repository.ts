import { mutateData, nowIso, readData } from "@/hooks";
import type { Schedule, ScheduleCreate, ScheduleUpdate } from "@/types";
import { v4 as uuidv4 } from "uuid";

export const schedulesRepository = {
  async findByProject(tenantId: string, projectId: string): Promise<Schedule[]> {
    const data = await readData();
    return data.schedules
      .filter(
        (schedule) =>
          schedule.tenant_id === tenantId &&
          schedule.project_id === projectId &&
          !schedule.archived_at
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  },

  async findById(scheduleId: string): Promise<Schedule | null> {
    const data = await readData();
    return data.schedules.find((schedule) => schedule.id === scheduleId && !schedule.archived_at) ?? null;
  },

  async findByProjectAndId(
    tenantId: string,
    projectId: string,
    scheduleId: string
  ): Promise<Schedule | null> {
    const data = await readData();
    const found = data.schedules.find(
      (schedule) =>
        schedule.id === scheduleId &&
        schedule.tenant_id === tenantId &&
        schedule.project_id === projectId &&
        !schedule.archived_at
    );
    if (!found) {
      // Diagnostic: if a lookup misses, log exactly which dimension
      // failed to match. This turns "schedule 404" into something a
      // developer can debug from production logs alone instead of
      // having to reproduce it.
      const candidate = data.schedules.find((s) => s.id === scheduleId);
      if (!candidate) {
        console.warn(
          `[schedules] not found: id=${scheduleId} (no schedule with this id in store)`
        );
      } else {
        const reasons: string[] = [];
        if (candidate.tenant_id !== tenantId) {
          reasons.push(`tenant_id mismatch (have=${candidate.tenant_id}, want=${tenantId})`);
        }
        if (candidate.project_id !== projectId) {
          reasons.push(`project_id mismatch (have=${candidate.project_id}, want=${projectId})`);
        }
        if (candidate.archived_at) {
          reasons.push(`archived at ${candidate.archived_at}`);
        }
        console.warn(
          `[schedules] not found: id=${scheduleId} → ${reasons.join("; ") || "unknown reason"}`
        );
      }
      return null;
    }
    return found;
  },

  async create(tenantId: string, projectId: string, input: ScheduleCreate): Promise<Schedule> {
    return mutateData(async (data) => {
      const now = nowIso();
      const schedule: Schedule = {
        id: uuidv4(),
        tenant_id: tenantId,
        project_id: projectId,
        name: input.name.trim() || "New Schedule",
        project_start_date: input.project_start_date,
        timezone: input.timezone ?? "UTC",
        default_calendar_id: input.default_calendar_id ?? null,
        critical_threshold: 0,
        view_state: { hidden_builtin_views: [] },
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      data.schedules.push(schedule);
      return schedule;
    });
  },

  async update(scheduleId: string, patch: ScheduleUpdate): Promise<Schedule | null> {
    return mutateData(async (data) => {
      const schedule = data.schedules.find((entry) => entry.id === scheduleId && !entry.archived_at);
      if (!schedule) return null;
      if (patch.name !== undefined) schedule.name = patch.name;
      if (patch.project_start_date !== undefined) schedule.project_start_date = patch.project_start_date;
      if (patch.timezone !== undefined) schedule.timezone = patch.timezone;
      if (patch.default_calendar_id !== undefined) schedule.default_calendar_id = patch.default_calendar_id ?? null;
      if (patch.critical_threshold !== undefined) schedule.critical_threshold = patch.critical_threshold;
      if (patch.view_state !== undefined) schedule.view_state = patch.view_state ?? {};
      schedule.updated_at = nowIso();
      return schedule;
    });
  },

  async archive(scheduleId: string): Promise<boolean> {
    return mutateData(async (data) => {
      const schedule = data.schedules.find((entry) => entry.id === scheduleId && !entry.archived_at);
      if (!schedule) return false;
      schedule.archived_at = nowIso();
      schedule.updated_at = schedule.archived_at;
      return true;
    });
  },

  async archiveByProject(
    tenantId: string,
    projectId: string
  ): Promise<{ deleted_count: number; deleted_ids: string[] }> {
    return mutateData(async (data) => {
      const deletedAt = nowIso();
      const deletedIds: string[] = [];

      for (const schedule of data.schedules) {
        if (
          schedule.tenant_id === tenantId &&
          schedule.project_id === projectId &&
          !schedule.archived_at
        ) {
          schedule.archived_at = deletedAt;
          schedule.updated_at = deletedAt;
          deletedIds.push(schedule.id);
        }
      }

      return {
        deleted_count: deletedIds.length,
        deleted_ids: deletedIds,
      };
    });
  },
};
