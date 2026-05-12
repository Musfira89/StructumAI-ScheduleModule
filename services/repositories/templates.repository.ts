import type {
  Calendar,
  Dependency,
  Schedule,
  ScheduleTemplate,
  ScheduleTemplateCreate,
  Task,
  TemplateBlueprintDependency,
  TemplateBlueprintTask,
} from "@/types";
import { v4 as uuidv4 } from "uuid";
import { BUILTIN_TEMPLATES } from "@/services/seeds/builtin-templates";
import { mapCalendar, mapDependency, mapTemplate, mapTask, queryDb, withTransaction } from "./repo-db";

export const templatesRepository = {
  async findAll(tenantId: string): Promise<ScheduleTemplate[]> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedule_templates
        WHERE tenant_id = $1
           OR is_builtin = true
        ORDER BY is_builtin DESC, name ASC
      `,
      [tenantId]
    );
    const stored = rows.map(mapTemplate);
    const storedIds = new Set(stored.map((template) => template.id));
    const merged = [
      ...BUILTIN_TEMPLATES.filter((template) => !storedIds.has(template.id)),
      ...stored,
    ];
    return merged.sort((a, b) => {
      if (a.is_builtin !== b.is_builtin) return a.is_builtin ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  },

  async findById(templateId: string): Promise<ScheduleTemplate | null> {
    const builtin = BUILTIN_TEMPLATES.find((template) => template.id === templateId);
    if (builtin) return builtin;
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedule_templates
        WHERE id = $1
        LIMIT 1
      `,
      [templateId]
    );
    return rows[0] ? mapTemplate(rows[0]) : null;
  },

  async findVisibleById(tenantId: string, templateId: string): Promise<ScheduleTemplate | null> {
    const builtin = BUILTIN_TEMPLATES.find((template) => template.id === templateId);
    if (builtin) return builtin;
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedule_templates
        WHERE id = $1
          AND tenant_id = $2
        LIMIT 1
      `,
      [templateId, tenantId]
    );
    return rows[0] ? mapTemplate(rows[0]) : null;
  },

  async createFromSchedule(
    tenantId: string,
    projectId: string,
    scheduleId: string,
    input: ScheduleTemplateCreate
  ): Promise<ScheduleTemplate> {
    return withTransaction(async (client) => {
      const scheduleResult = await client.query(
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
      if (!scheduleResult.rows[0]) throw new Error("Schedule not found");

      const tasksResult = await client.query(
        `
          SELECT *
          FROM tasks
          WHERE schedule_id = $1
            AND archived_at IS NULL
          ORDER BY sort_order ASC
        `,
        [scheduleId]
      );
      const depsResult = await client.query(
        `
          SELECT *
          FROM dependencies
          WHERE schedule_id = $1
          ORDER BY created_at ASC
        `,
        [scheduleId]
      );

      const schedule = scheduleResult.rows[0] as Record<string, unknown>;
      const tasks = tasksResult.rows.map(mapTask);
      const dependencies = depsResult.rows as Dependency[];
      const calendarResult = schedule.default_calendar_id
        ? await client.query(
            `
              SELECT *
              FROM calendars
              WHERE id = $1
                AND archived_at IS NULL
              LIMIT 1
            `,
            [schedule.default_calendar_id]
          )
        : { rows: [] };
      const calendar = calendarResult.rows[0] ? mapCalendar(calendarResult.rows[0]) : null;

      const refMap = new Map<string, string>();
      for (const task of tasks) {
        refMap.set(task.task_uid, uuidv4());
      }

      const blueprintTasks: TemplateBlueprintTask[] = tasks.map((task, index) => ({
        ref_id: refMap.get(task.task_uid)!,
        parent_ref_id: task.parent_id ? refMap.get(task.parent_id) ?? null : null,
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

      const blueprintDeps: TemplateBlueprintDependency[] = dependencies
        .filter(
          (dep) =>
            refMap.has(dep.predecessor_task_uid) && refMap.has(dep.successor_task_uid)
        )
        .map((dep) => ({
          predecessor_ref_id: refMap.get(dep.predecessor_task_uid)!,
          successor_ref_id: refMap.get(dep.successor_task_uid)!,
          link_type: dep.link_type,
          lag_value: dep.lag_value,
          lag_unit: dep.lag_unit,
        }));

      const insertResult = await client.query(
        `
          INSERT INTO schedule_templates (
            tenant_id, name, description, category, is_builtin, task_count,
            dependency_count, tasks, dependencies, calendar
          ) VALUES (
            $1, $2, $3, $4, false, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb
          )
          RETURNING *
        `,
        [
          tenantId,
          input.name.trim(),
          input.description?.trim() ?? "",
          input.category?.trim() ?? "Custom",
          blueprintTasks.length,
          blueprintDeps.length,
          JSON.stringify(blueprintTasks),
          JSON.stringify(blueprintDeps),
          JSON.stringify(
            calendar
              ? {
                  workweek: calendar.workweek,
                  holidays: calendar.holidays,
                  hours_per_day: calendar.hours_per_day,
                }
              : null
          ),
        ]
      );

      return mapTemplate(insertResult.rows[0]);
    });
  },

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
    return withTransaction(async (client) => {
      const template =
        BUILTIN_TEMPLATES.find((item) => item.id === templateId) ??
        (await this.findVisibleById(tenantId, templateId));
      if (!template) throw new Error("Template not found");

      const scheduleId = uuidv4();
      const scheduleResult = await client.query(
        `
          INSERT INTO schedules (
            id, tenant_id, project_id, name, project_start_date, timezone,
            default_calendar_id, critical_threshold, view_state
          ) VALUES (
            $1, $2, $3, $4, $5::date, $6, $7, 0, $8::jsonb
          )
          RETURNING *
        `,
        [
          scheduleId,
          tenantId,
          projectId,
          scheduleName.trim(),
          projectStartDate,
          timezone,
          defaultCalendarId,
          JSON.stringify({ hidden_builtin_views: [] }),
        ]
      );
      const schedule = mapTemplateSchedule(scheduleResult.rows[0]);

      const uidMap = new Map<string, string>();
      const pendingTasks: Task[] = [];

      for (const blueprint of template.tasks) {
        const taskUid = uuidv4();
        uidMap.set(blueprint.ref_id, taskUid);
        const taskResult = await client.query(
          `
            INSERT INTO tasks (
              task_uid, schedule_id, tenant_id, project_id, display_id, wbs, parent_id,
              outline_level, sort_order, name, duration_minutes, start_at, finish_at,
              is_milestone, is_summary, calendar_id, constraint_type, constraint_date,
              deadline, percent_complete, actual_start, actual_finish, remaining_minutes,
              is_critical, total_float_min, free_float_min, early_start, early_finish,
              late_start, late_finish, notes, custom_fields, area, trade, zone, building,
              level_floor, work_package, responsible_company, is_long_lead,
              is_permit_inspection, weekend_work_override, sat_work_override, sun_work_override
            ) VALUES (
              $1, $2, $3, $4, $5, NULL, $6,
              $7, $8, $9, $10, NULL, NULL,
              $11, false, NULL, $12, NULL,
              NULL, 0, NULL, NULL, $13,
              false, NULL, NULL, NULL, NULL,
              NULL, NULL, $14, '{}'::jsonb, $15, $16, $17, $18,
              $19, $20, $21, $22,
              $23, false, false, false
            )
            RETURNING *
          `,
          [
            taskUid,
            scheduleId,
            tenantId,
            projectId,
            blueprint.sort_order,
            blueprint.parent_ref_id ? uidMap.get(blueprint.parent_ref_id) ?? null : null,
            blueprint.outline_level,
            blueprint.sort_order,
            blueprint.name,
            blueprint.is_milestone ? 0 : blueprint.duration_minutes,
            blueprint.is_milestone,
            blueprint.constraint_type ?? "ASAP",
            blueprint.is_milestone ? 0 : blueprint.duration_minutes,
            blueprint.notes ?? null,
            blueprint.area ?? null,
            blueprint.trade ?? null,
            blueprint.zone ?? null,
            blueprint.building ?? null,
            blueprint.level_floor ?? null,
            blueprint.work_package ?? null,
            blueprint.responsible_company ?? null,
            Boolean(blueprint.is_long_lead),
            Boolean(blueprint.is_permit_inspection),
          ]
        );
        pendingTasks.push(mapTask(taskResult.rows[0]));
      }

      const pendingDeps: Dependency[] = [];
      for (const dep of template.dependencies) {
        const predecessorUid = uidMap.get(dep.predecessor_ref_id);
        const successorUid = uidMap.get(dep.successor_ref_id);
        if (!predecessorUid || !successorUid) continue;
        const depResult = await client.query(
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
            predecessorUid,
            successorUid,
            dep.link_type,
            dep.lag_value,
            dep.lag_unit,
          ]
        );
        pendingDeps.push(mapDependency(depResult.rows[0]));
      }

      return { schedule, tasks: pendingTasks, dependencies: pendingDeps };
    });
  },

  async remove(tenantId: string, templateId: string): Promise<boolean> {
    const { rowCount } = await queryDb(
      `
        DELETE FROM schedule_templates
        WHERE id = $1
          AND tenant_id = $2
          AND is_builtin = false
      `,
      [templateId, tenantId]
    );
    return Boolean(rowCount);
  },

  async upsert(template: ScheduleTemplate): Promise<void> {
    await queryDb(
      `
        INSERT INTO schedule_templates (
          id, tenant_id, name, description, category, is_builtin, task_count,
          dependency_count, tasks, dependencies, calendar
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb
        )
        ON CONFLICT (id) DO UPDATE SET
          tenant_id = EXCLUDED.tenant_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category = EXCLUDED.category,
          is_builtin = EXCLUDED.is_builtin,
          task_count = EXCLUDED.task_count,
          dependency_count = EXCLUDED.dependency_count,
          tasks = EXCLUDED.tasks,
          dependencies = EXCLUDED.dependencies,
          calendar = EXCLUDED.calendar
      `,
      [
        template.id,
        template.tenant_id,
        template.name,
        template.description,
        template.category,
        template.is_builtin,
        template.task_count,
        template.dependency_count,
        JSON.stringify(template.tasks),
        JSON.stringify(template.dependencies),
        JSON.stringify(template.calendar),
      ]
    );
  },
};

function mapTemplateSchedule(row: Record<string, unknown>): Schedule {
  return {
    id: String(row.id),
    tenant_id: String(row.tenant_id),
    project_id: String(row.project_id),
    name: String(row.name),
    project_start_date:
      row.project_start_date instanceof Date
        ? row.project_start_date.toISOString().slice(0, 10)
        : String(row.project_start_date).slice(0, 10),
    timezone: String(row.timezone),
    default_calendar_id: row.default_calendar_id == null ? null : String(row.default_calendar_id),
    critical_threshold: Number(row.critical_threshold ?? 0),
    view_state:
      row.view_state && typeof row.view_state === "object" && !Array.isArray(row.view_state)
        ? (row.view_state as Record<string, unknown>)
        : {},
    archived_at: row.archived_at == null ? null : row.archived_at instanceof Date ? row.archived_at.toISOString() : String(row.archived_at),
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}
