// ═══════════════════════════════════════════════════════════════
// VALIDATION — Zod schemas for scheduling module
// Used in controllers to validate request bodies
// ═══════════════════════════════════════════════════════════════

import { z } from "zod";

// ── Shared primitives ──────────────────────────────────────────

const uuid = z.string().uuid();
const linkType = z.enum(["FS", "SS", "FF", "SF"]);
const lagUnit = z.enum(["m", "h", "d", "w"]);
const constraintType = z.enum(["ASAP", "SNET", "FNET", "MSO", "MFO"]);
const timescale = z.enum(["day", "week", "month", "quarter"]);
const isoDatetime = z.string().datetime({ offset: true }).optional().nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD format");
const optionalText = z.string().max(255).optional().nullable();

// ── Calendar ───────────────────────────────────────────────────

const timeWindow = z.tuple([
  z.string().regex(/^\d{2}:\d{2}$/),
  z.string().regex(/^\d{2}:\d{2}$/),
]);

const workWeek = z.object({
  mon: z.array(timeWindow),
  tue: z.array(timeWindow),
  wed: z.array(timeWindow),
  thu: z.array(timeWindow),
  fri: z.array(timeWindow),
  sat: z.array(timeWindow),
  sun: z.array(timeWindow),
});

const holiday = z.object({
  date: isoDate,
  label: z.string().min(1).max(200),
});

const calendarException = z.object({
  date: isoDate,
  is_working: z.boolean(),
  windows: z.array(timeWindow),
  label: z.string().max(200),
});

export const createCalendarSchema = z.object({
  name: z.string().min(1).max(100),
  is_default: z.boolean().optional().default(false),
  workweek: workWeek.optional(),
  holidays: z.array(holiday).optional().default([]),
  exceptions: z.array(calendarException).optional().default([]),
  hours_per_day: z.number().positive().max(24).optional().default(8),
  timezone: z.string().min(1).optional().default("UTC"),
  allow_weekend_work: z.boolean().optional().default(false),
});

export const updateCalendarSchema = createCalendarSchema.partial();

// ── Schedule ───────────────────────────────────────────────────

export const createScheduleSchema = z.object({
  name: z.string().min(1).max(255),
  project_start_date: isoDate,
  timezone: z.string().min(1).optional().default("UTC"),
  default_calendar_id: uuid.optional().nullable(),
});

export const updateScheduleSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  project_start_date: isoDate.optional(),
  timezone: z.string().min(1).optional(),
  default_calendar_id: uuid.optional().nullable(),
  critical_threshold: z.number().int().min(0).optional(),
  view_state: z.record(z.string(), z.unknown()).optional(),
});

// ── Task ───────────────────────────────────────────────────────

export const createTaskSchema = z.object({
  name: z.string().min(1).max(500),
  parent_id: uuid.optional().nullable(),
  // 5 working days (8h * 60m * 5). Short enough to feel like a "new" task,
  // long enough that the resulting bar is visible at the default Week zoom
  // (~85px wide) instead of a 17px stub the user has to hunt for.
  duration_minutes: z.number().int().min(0).optional().default(2400),
  is_milestone: z.boolean().optional().default(false),
  start_at: isoDatetime,
  calendar_id: uuid.optional().nullable(),
  constraint_type: constraintType.optional().default("ASAP"),
  constraint_date: isoDatetime,
  deadline: isoDatetime,
  notes: z.string().max(5000).optional().nullable(),
  custom_fields: z.record(z.string(), z.unknown()).optional().default({}),
  area: optionalText,
  trade: optionalText,
  zone: optionalText,
  building: optionalText,
  level_floor: optionalText,
  work_package: optionalText,
  responsible_company: optionalText,
  is_long_lead: z.boolean().optional().default(false),
  is_permit_inspection: z.boolean().optional().default(false),
  weekend_work_override: z.boolean().optional().default(false),
  sat_work_override: z.boolean().optional().default(false),
  sun_work_override: z.boolean().optional().default(false),
  insert_after: uuid.optional().nullable(), // for sort_order placement
});

export const updateTaskSchema = z.object({
  name: z.string().min(1).max(500).optional(),
  parent_id: uuid.optional().nullable(),
  duration_minutes: z.number().int().min(0).optional(),
  is_milestone: z.boolean().optional(),
  start_at: isoDatetime,
  finish_at: isoDatetime,
  calendar_id: uuid.optional().nullable(),
  constraint_type: constraintType.optional(),
  constraint_date: isoDatetime,
  deadline: isoDatetime,
  percent_complete: z.number().min(0).max(100).optional(),
  actual_start: isoDatetime,
  actual_finish: isoDatetime,
  remaining_minutes: z.number().int().min(0).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
  custom_fields: z.record(z.string(), z.unknown()).optional(),
  area: optionalText,
  trade: optionalText,
  zone: optionalText,
  building: optionalText,
  level_floor: optionalText,
  work_package: optionalText,
  responsible_company: optionalText,
  is_long_lead: z.boolean().optional(),
  is_permit_inspection: z.boolean().optional(),
  weekend_work_override: z.boolean().optional(),
  sat_work_override: z.boolean().optional(),
  sun_work_override: z.boolean().optional(),
});

// Predecessor string pattern: "12FS+3d" or "12" or "18SS" or "22FF-2d"
export const predecessorStringSchema = z
  .string()
  .min(1)
  .max(500)
  .describe("Comma-separated predecessor strings like '12FS+3d,18SS,22FF-2d'");

// ── Dependency ─────────────────────────────────────────────────

export const createDependencySchema = z.object({
  predecessor_task_uid: uuid,
  successor_task_uid: uuid,
  link_type: linkType.optional().default("FS"),
  lag_value: z.number().optional().default(0),
  lag_unit: lagUnit.optional().default("d"),
});

export const updateDependencySchema = z.object({
  link_type: linkType.optional(),
  lag_value: z.number().optional(),
  lag_unit: lagUnit.optional(),
});

// ── Batch operations ───────────────────────────────────────────

export const batchTaskSchema = z.object({
  operations: z.array(
    z.discriminatedUnion("op", [
      z.object({ op: z.literal("create"), data: createTaskSchema }),
      z.object({ op: z.literal("update"), task_uid: uuid, data: updateTaskSchema }),
      z.object({ op: z.literal("delete"), task_uid: uuid }),
    ])
  ).min(1).max(200),
});

// ── Reorder ────────────────────────────────────────────────────

export const reorderSchema = z.object({
  operations: z.array(
    z.object({
      task_uid: uuid,
      new_sort_order: z.number(),
      new_outline_level: z.number().int().min(0),
      new_parent_id: uuid.optional().nullable(),
    })
  ).min(1),
});

export const bulkMoveTasksSchema = z.object({
  action: z.literal("bulk_move"),
  moves: z
    .array(
      z.object({
        task_uid: uuid,
        start_at: z.string().datetime({ offset: true }),
      })
    )
    .min(1)
    .max(200),
});

// ── Views ──────────────────────────────────────────────────────

export const createViewSchema = z.object({
  name: z.string().min(1).max(100),
  is_default: z.boolean().optional().default(false),
  columns: z.array(
    z.object({
      field: z.string(),
      width: z.number().positive(),
      visible: z.boolean(),
    })
  ),
  filters: z.array(
    z.object({
      field: z.string(),
      operator: z.enum(["eq", "neq", "gt", "lt", "gte", "lte", "contains", "in"]),
      value: z.unknown(),
    })
  ).optional().default([]),
  sort_by: z.object({
    field: z.string(),
    direction: z.enum(["asc", "desc"]),
  }).optional().nullable(),
  group_by: z.string().optional().nullable(),
  timescale: timescale.optional().default("week"),
  task_uids: z.array(z.string()).optional().nullable(),
});

export const updateViewSchema = createViewSchema.partial();

// ── Templates ─────────────────────────────────────────────────

export const createTemplateSchema = z.object({
  schedule_id: uuid,
  name: z.string().min(1).max(255),
  description: z.string().max(2000).optional().default(""),
  category: z.string().min(1).max(100).optional().default("Custom"),
});

export const applyTemplateSchema = z.object({
  name: z.string().min(1).max(255),
  project_start_date: isoDate,
  timezone: z.string().min(1).optional().default("UTC"),
});

// ── Query params ───────────────────────────────────────────────

export const scheduleIdParam = z.object({
  projectId: uuid,
  scheduleId: uuid,
});

export const taskIdParam = z.object({
  projectId: uuid,
  scheduleId: uuid,
  taskUid: uuid,
});
