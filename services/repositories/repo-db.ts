import type { PoolClient } from "pg";
import pool from "@/db";
import { ensureRuntimeSchema } from "@/db/runtime-schema";
import type {
  BaselineSnapshot,
  Calendar,
  Dependency,
  SavedView,
  Schedule,
  ScheduleBaseline,
  ScheduleBaselineTask,
  ScheduleTemplate,
  Task,
} from "@/types";

type DbRow = Record<string, unknown>;

export async function queryDb<T extends DbRow = DbRow>(text: string, params: unknown[] = []) {
  await ensureRuntimeSchema();
  return pool.query<T>(text, params);
}

export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  await ensureRuntimeSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function mapSchedule(row: DbRow): Schedule {
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    project_id: asString(row.project_id),
    name: asString(row.name),
    project_start_date: asDateOnly(row.project_start_date),
    timezone: asString(row.timezone),
    default_calendar_id: asNullableString(row.default_calendar_id),
    critical_threshold: asNumber(row.critical_threshold, 0),
    view_state: asJsonObject(row.view_state),
    archived_at: asNullableIso(row.archived_at),
    created_at: asIso(row.created_at),
    updated_at: asIso(row.updated_at),
  };
}

export function mapCalendar(row: DbRow): Calendar {
  const workweek = normalizeWorkweek(
    asJsonObject(row.workweek) as Partial<Calendar["workweek"]>
  );
  const holidays = asJsonArray(row.holidays) as unknown as Calendar["holidays"];
  const exceptions = asJsonArray(row.exceptions) as unknown as Calendar["exceptions"];
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    project_id: asString(row.project_id),
    name: asString(row.name),
    is_default: Boolean(row.is_default),
    workweek,
    holidays,
    exceptions,
    hours_per_day: asNumber(row.hours_per_day, 8),
    timezone: asString(row.timezone),
    allow_weekend_work: Boolean(row.allow_weekend_work),
    archived_at: asNullableIso(row.archived_at),
    created_at: asIso(row.created_at),
    updated_at: asIso(row.updated_at),
  };
}

function normalizeWorkweek(
  input: Partial<Calendar["workweek"]> | null | undefined
): Calendar["workweek"] {
  const empty: Calendar["workweek"] = {
    mon: [],
    tue: [],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
    sun: [],
  };
  if (!input) return empty;
  return {
    mon: Array.isArray(input.mon) ? input.mon : [],
    tue: Array.isArray(input.tue) ? input.tue : [],
    wed: Array.isArray(input.wed) ? input.wed : [],
    thu: Array.isArray(input.thu) ? input.thu : [],
    fri: Array.isArray(input.fri) ? input.fri : [],
    sat: Array.isArray(input.sat) ? input.sat : [],
    sun: Array.isArray(input.sun) ? input.sun : [],
  };
}

export function mapTask(row: DbRow): Task {
  return {
    task_uid: asString(row.task_uid),
    schedule_id: asString(row.schedule_id),
    tenant_id: asString(row.tenant_id),
    project_id: asString(row.project_id),
    display_id: asNumber(row.display_id, 0),
    wbs: asNullableString(row.wbs),
    parent_id: asNullableString(row.parent_id),
    outline_level: asNumber(row.outline_level, 0),
    sort_order: asNumber(row.sort_order, 0),
    name: asString(row.name),
    duration_minutes: asNumber(row.duration_minutes, 0),
    start_at: asNullableIso(row.start_at),
    finish_at: asNullableIso(row.finish_at),
    is_milestone: Boolean(row.is_milestone),
    is_summary: Boolean(row.is_summary),
    calendar_id: asNullableString(row.calendar_id),
    constraint_type: asString(row.constraint_type) as Task["constraint_type"],
    constraint_date: asNullableIso(row.constraint_date),
    deadline: asNullableIso(row.deadline),
    percent_complete: asNumber(row.percent_complete, 0),
    actual_start: asNullableIso(row.actual_start),
    actual_finish: asNullableIso(row.actual_finish),
    remaining_minutes: asNullableNumber(row.remaining_minutes),
    is_critical: Boolean(row.is_critical),
    total_float_min: asNullableNumber(row.total_float_min),
    free_float_min: asNullableNumber(row.free_float_min),
    early_start: asNullableIso(row.early_start),
    early_finish: asNullableIso(row.early_finish),
    late_start: asNullableIso(row.late_start),
    late_finish: asNullableIso(row.late_finish),
    notes: asNullableString(row.notes),
    custom_fields: asJsonObject(row.custom_fields),
    area: asNullableString(row.area),
    trade: asNullableString(row.trade),
    zone: asNullableString(row.zone),
    building: asNullableString(row.building),
    level_floor: asNullableString(row.level_floor),
    work_package: asNullableString(row.work_package),
    responsible_company: asNullableString(row.responsible_company),
    is_long_lead: Boolean(row.is_long_lead),
    is_permit_inspection: Boolean(row.is_permit_inspection),
    weekend_work_override: Boolean(row.weekend_work_override),
    sat_work_override: Boolean(row.sat_work_override),
    sun_work_override: Boolean(row.sun_work_override),
    archived_at: asNullableIso(row.archived_at),
    created_at: asIso(row.created_at),
    updated_at: asIso(row.updated_at),
  };
}

export function mapDependency(row: DbRow): Dependency {
  return {
    id: asString(row.id),
    schedule_id: asString(row.schedule_id),
    tenant_id: asString(row.tenant_id),
    project_id: asString(row.project_id),
    predecessor_task_uid: asString(row.predecessor_task_uid),
    successor_task_uid: asString(row.successor_task_uid),
    link_type: asString(row.link_type) as Dependency["link_type"],
    lag_value: asNumber(row.lag_value, 0),
    lag_unit: asString(row.lag_unit) as Dependency["lag_unit"],
    is_driving: Boolean(row.is_driving),
    created_at: asIso(row.created_at),
    updated_at: asIso(row.updated_at),
  };
}

export function mapSavedView(row: DbRow): SavedView {
  const taskUids = Array.isArray(row.task_uids)
    ? row.task_uids.map((value) => String(value))
    : null;
  return {
    id: asString(row.id),
    schedule_id: asString(row.schedule_id),
    tenant_id: asString(row.tenant_id),
    name: asString(row.name),
    is_default: Boolean(row.is_default),
    columns: asJsonArray(row.columns) as SavedView["columns"],
    filters: asJsonArray(row.filters) as SavedView["filters"],
    sort_by: (row.sort_by ?? null) as SavedView["sort_by"],
    group_by: asNullableString(row.group_by),
    timescale: asString(row.timescale) as SavedView["timescale"],
    task_uids: taskUids,
    created_at: asIso(row.created_at),
    updated_at: asIso(row.updated_at),
  };
}

export function mapBaseline(row: DbRow): ScheduleBaseline {
  return {
    baseline_id: asString(row.baseline_id),
    schedule_id: asString(row.schedule_id),
    tenant_id: asString(row.tenant_id),
    project_id: asString(row.project_id),
    name: asString(row.name),
    captured_at: asIso(row.captured_at),
    s3_key: asNullableString(row.s3_key),
    created_at: asIso(row.created_at),
  };
}

export function mapBaselineTask(row: DbRow): ScheduleBaselineTask {
  return {
    baseline_task_uid: asString(row.baseline_task_uid),
    baseline_id: asString(row.baseline_id),
    task_uid: asString(row.task_uid),
    display_id: asNumber(row.display_id, 0),
    task_name: asString(row.task_name),
    baseline_start: asNullableIso(row.baseline_start),
    baseline_finish: asNullableIso(row.baseline_finish),
    baseline_duration_minutes: asNumber(row.baseline_duration_minutes, 0),
  };
}

export function mapBaselineSnapshot(
  baselineRow: DbRow | null,
  taskRows: DbRow[]
): BaselineSnapshot | null {
  if (!baselineRow) return null;
  return {
    baseline: mapBaseline(baselineRow),
    tasks: taskRows.map(mapBaselineTask),
  };
}

export function mapTemplate(row: DbRow): ScheduleTemplate {
  return {
    id: asString(row.id),
    tenant_id: asString(row.tenant_id),
    name: asString(row.name),
    description: asString(row.description),
    category: asString(row.category),
    is_builtin: Boolean(row.is_builtin),
    task_count: asNumber(row.task_count, 0),
    dependency_count: asNumber(row.dependency_count, 0),
    tasks: asJsonArray(row.tasks) as ScheduleTemplate["tasks"],
    dependencies: asJsonArray(row.dependencies) as ScheduleTemplate["dependencies"],
    calendar: (row.calendar ?? null) as ScheduleTemplate["calendar"],
    created_at: asIso(row.created_at),
    updated_at: asIso(row.updated_at),
  };
}

export function asString(value: unknown) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

export function asNullableString(value: unknown) {
  return value == null ? null : String(value);
}

export function asNumber(value: unknown, fallback = 0) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function asNullableNumber(value: unknown) {
  if (value == null) return null;
  return asNumber(value);
}

export function asIso(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date(String(value)).toISOString();
}

export function asNullableIso(value: unknown) {
  if (value == null) return null;
  return asIso(value);
}

export function asDateOnly(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string") return value.slice(0, 10);
  return String(value).slice(0, 10);
}

export function asJsonObject(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asJsonArray(value: unknown) {
  return Array.isArray(value) ? value : [];
}
