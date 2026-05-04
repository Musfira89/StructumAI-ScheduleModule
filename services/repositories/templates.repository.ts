// ═══════════════════════════════════════════════════════════════
// REPOSITORY — Schedule Templates
//
// Stores reusable schedule blueprints. A template captures the
// task hierarchy and dependencies from an existing schedule,
// stripping computed fields (dates, float, critical path) so
// they get recalculated when applied to a fresh schedule.
// ═══════════════════════════════════════════════════════════════

import { mutateData, nowIso, readData } from "@/hooks";
import type {
  ScheduleTemplate,
  ScheduleTemplateCreate,
  TemplateBlueprintTask,
  TemplateBlueprintDependency,
  Task,
  Dependency,
  Calendar,
  Schedule,
} from "@/types";
import { v4 as uuidv4 } from "uuid";
import { BUILTIN_TEMPLATES } from "@/services/seeds/builtin-templates";

export const templatesRepository = {
  /** List all templates visible to a tenant (including built-ins) */
  async findAll(tenantId: string): Promise<ScheduleTemplate[]> {
    const data = await readData();
    const stored = data.templates ?? [];

    // Merge built-ins: if a built-in id is already persisted (from a
    // previous seed run), use the stored copy; otherwise inject the
    // in-memory definition so they always appear without a migration.
    const storedIds = new Set(stored.map((t) => t.id));
    const merged: ScheduleTemplate[] = [
      ...BUILTIN_TEMPLATES.filter((bt) => !storedIds.has(bt.id)),
      ...stored.filter((t) => t.tenant_id === tenantId || t.is_builtin),
    ];

    return merged.sort((a, b) => {
      // Built-ins first, then by name
      if (a.is_builtin !== b.is_builtin) return a.is_builtin ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  },

  /** Get a single template by ID — checks built-ins first, then the store */
  async findById(templateId: string): Promise<ScheduleTemplate | null> {
    const builtin = BUILTIN_TEMPLATES.find((t) => t.id === templateId);
    if (builtin) return builtin;
    const data = await readData();
    return (data.templates ?? []).find((t) => t.id === templateId) ?? null;
  },

  /**
   * Create a template from an existing schedule.
   * Snapshots all tasks + dependencies, strips computed/runtime fields.
   */
  async createFromSchedule(
    tenantId: string,
    scheduleId: string,
    input: ScheduleTemplateCreate
  ): Promise<ScheduleTemplate> {
    return mutateData(async (data) => {
      const schedule = data.schedules.find(
        (s) => s.id === scheduleId && !s.archived_at
      );
      if (!schedule) throw new Error("Schedule not found");

      const tasks = data.tasks.filter(
        (t) => t.schedule_id === scheduleId && !t.archived_at
      );
      const deps = data.dependencies.filter(
        (d) => d.schedule_id === scheduleId
      );
      const calendar = data.calendars.find(
        (c) => c.id === schedule.default_calendar_id && !c.archived_at
      );

      // Build ref_id map: task_uid → ref_id (short uuid for compactness)
      const refMap = new Map<string, string>();
      for (const task of tasks) {
        refMap.set(task.task_uid, uuidv4());
      }

      const blueprintTasks: TemplateBlueprintTask[] = tasks
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((task, index) => ({
          ref_id: refMap.get(task.task_uid)!,
          parent_ref_id: task.parent_id ? (refMap.get(task.parent_id) ?? null) : null,
          outline_level: task.outline_level,
          sort_order: index + 1,
          name: task.name,
          duration_minutes: task.duration_minutes,
          is_milestone: task.is_milestone,
          constraint_type: task.constraint_type,
          notes: task.notes,
          area: task.area,
          trade: task.trade,
          zone: task.zone,
          building: task.building,
          level_floor: task.level_floor,
          work_package: task.work_package,
          responsible_company: task.responsible_company,
          is_long_lead: task.is_long_lead,
          is_permit_inspection: task.is_permit_inspection,
        }));

      const blueprintDeps: TemplateBlueprintDependency[] = deps
        .filter(
          (d) => refMap.has(d.predecessor_task_uid) && refMap.has(d.successor_task_uid)
        )
        .map((d) => ({
          predecessor_ref_id: refMap.get(d.predecessor_task_uid)!,
          successor_ref_id: refMap.get(d.successor_task_uid)!,
          link_type: d.link_type,
          lag_value: d.lag_value,
          lag_unit: d.lag_unit,
        }));

      const now = nowIso();
      const template: ScheduleTemplate = {
        id: uuidv4(),
        tenant_id: tenantId,
        name: input.name.trim(),
        description: input.description?.trim() ?? "",
        category: input.category?.trim() ?? "Custom",
        is_builtin: false,
        task_count: blueprintTasks.length,
        dependency_count: blueprintDeps.length,
        tasks: blueprintTasks,
        dependencies: blueprintDeps,
        calendar: calendar
          ? {
              workweek: calendar.workweek,
              holidays: calendar.holidays,
              hours_per_day: calendar.hours_per_day,
            }
          : null,
        created_at: now,
        updated_at: now,
      };

      data.templates = data.templates ?? [];
      data.templates.push(template);
      return template;
    });
  },

  /**
   * Apply a template to create a brand new schedule with tasks + deps.
   * Returns the new schedule, tasks, and dependencies (caller must recalc).
   */
  async applyToNewSchedule(
    tenantId: string,
    projectId: string,
    templateId: string,
    scheduleName: string,
    projectStartDate: string,
    timezone: string,
    defaultCalendarId: string
  ): Promise<{
    schedule: Schedule;
    tasks: Task[];
    dependencies: Dependency[];
  }> {
    return mutateData(async (data) => {
      // Built-in templates live in memory, not in the JSON store — look there first.
      const template =
        BUILTIN_TEMPLATES.find((t) => t.id === templateId) ??
        (data.templates ?? []).find((t) => t.id === templateId);
      if (!template) throw new Error("Template not found");

      const now = nowIso();
      const scheduleId = uuidv4();

      // Create the schedule
      const schedule: Schedule = {
        id: scheduleId,
        tenant_id: tenantId,
        project_id: projectId,
        name: scheduleName.trim(),
        project_start_date: projectStartDate,
        timezone,
        default_calendar_id: defaultCalendarId,
        critical_threshold: 0,
        view_state: { hidden_builtin_views: [] },
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      data.schedules.push(schedule);

      // Map ref_id → real task_uid
      const uidMap = new Map<string, string>();
      const newTasks: Task[] = [];

      for (const bp of template.tasks) {
        const taskUid = uuidv4();
        uidMap.set(bp.ref_id, taskUid);

        const task: Task = {
          task_uid: taskUid,
          schedule_id: scheduleId,
          tenant_id: tenantId,
          project_id: projectId,
          display_id: bp.sort_order,
          wbs: null,
          parent_id: bp.parent_ref_id ? (uidMap.get(bp.parent_ref_id) ?? null) : null,
          outline_level: bp.outline_level,
          sort_order: bp.sort_order,
          name: bp.name,
          duration_minutes: bp.duration_minutes,
          start_at: null,
          finish_at: null,
          is_milestone: bp.is_milestone,
          is_summary: false,
          calendar_id: null,
          constraint_type: bp.constraint_type ?? "ASAP",
          constraint_date: null,
          deadline: null,
          percent_complete: 0,
          actual_start: null,
          actual_finish: null,
          remaining_minutes: bp.duration_minutes,
          is_critical: false,
          total_float_min: null,
          free_float_min: null,
          early_start: null,
          early_finish: null,
          late_start: null,
          late_finish: null,
          notes: bp.notes,
          custom_fields: {},
          area: bp.area,
          trade: bp.trade,
          zone: bp.zone,
          building: bp.building,
          level_floor: bp.level_floor,
          work_package: bp.work_package,
          responsible_company: bp.responsible_company,
          is_long_lead: bp.is_long_lead,
          is_permit_inspection: bp.is_permit_inspection,
          weekend_work_override: false,
          sat_work_override: false,
          sun_work_override: false,
          archived_at: null,
          created_at: now,
          updated_at: now,
        };
        newTasks.push(task);
      }
      data.tasks.push(...newTasks);

      // Create dependencies
      const newDeps: Dependency[] = [];
      for (const bpDep of template.dependencies) {
        const predUid = uidMap.get(bpDep.predecessor_ref_id);
        const succUid = uidMap.get(bpDep.successor_ref_id);
        if (!predUid || !succUid) continue;

        const dep: Dependency = {
          id: uuidv4(),
          schedule_id: scheduleId,
          tenant_id: tenantId,
          project_id: projectId,
          predecessor_task_uid: predUid,
          successor_task_uid: succUid,
          link_type: bpDep.link_type,
          lag_value: bpDep.lag_value,
          lag_unit: bpDep.lag_unit,
          is_driving: false,
          created_at: now,
          updated_at: now,
        };
        newDeps.push(dep);
      }
      data.dependencies.push(...newDeps);

      return { schedule, tasks: newTasks, dependencies: newDeps };
    });
  },

  /** Delete a user-created template (built-ins cannot be deleted) */
  async remove(templateId: string): Promise<boolean> {
    return mutateData(async (data) => {
      data.templates = data.templates ?? [];
      const idx = data.templates.findIndex((t) => t.id === templateId);
      if (idx === -1) return false;
      if (data.templates[idx].is_builtin) return false;
      data.templates.splice(idx, 1);
      return true;
    });
  },

  /** Upsert a template (used for seeding built-ins) */
  async upsert(template: ScheduleTemplate): Promise<void> {
    return mutateData(async (data) => {
      data.templates = data.templates ?? [];
      const idx = data.templates.findIndex((t) => t.id === template.id);
      if (idx >= 0) {
        data.templates[idx] = template;
      } else {
        data.templates.push(template);
      }
    });
  },
};
