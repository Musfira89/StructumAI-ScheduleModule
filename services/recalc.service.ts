// ═══════════════════════════════════════════════════════════════
// SERVICE — recalc.service.ts
//
// Orchestrates: load data from repos → run engine → persist results.
// Two entry points:
//   recalculateSchedule(scheduleId)  — full recalc
//   recalculateFromTask(taskUid)     — incremental recalc
//
// No req/res, no SQL strings. Calls repositories and engine only.
// ═══════════════════════════════════════════════════════════════

import { tasksRepository } from "./repositories/tasks.repository";
import { dependenciesRepository } from "./repositories/dependencies.repository";
import { schedulesRepository } from "./repositories/schedules.repository";
import { calendarsRepository } from "./repositories/calendars.repository";
import {
  recalculateAll,
  recalculateFromTask as engineRecalcFrom,
  type EngineResult,
  type EngineInput,
} from "@/lib/scheduling/scheduling-engine";
import {
  computeEffectiveHoursPerDay,
  type CalendarData,
} from "@/lib/scheduling/calendar-resolver";
import type { Calendar, Task } from "@/types";

export interface RecalcServiceResult {
  affectedTaskUids: string[];
  /** The full patch set — the client applies this to update its store */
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
  }[];
  warnings: EngineResult["warnings"];
}

/**
 * Full schedule recalculation.
 * Loads all data, runs engine, persists results.
 */
export async function recalculateSchedule(
  scheduleId: string
): Promise<RecalcServiceResult> {
  // 1. Load schedule
  const schedule = await schedulesRepository.findById(scheduleId);
  if (!schedule) throw new Error(`Schedule ${scheduleId} not found`);

  // 2. Load all data
  const [tasks, dependencies] = await Promise.all([
    tasksRepository.findBySchedule(scheduleId),
    dependenciesRepository.findBySchedule(scheduleId),
  ]);

  // 3. Load calendar
  const [calendarData, calendarsById] = await Promise.all([
    loadCalendar(schedule.tenant_id, schedule.project_id, schedule.default_calendar_id),
    loadCalendarsById(schedule.tenant_id, schedule.project_id),
  ]);

  // 4. Run engine
  const engineInput: EngineInput = {
    tasks,
    dependencies,
    calendar: calendarData,
    calendarsById,
    projectStart: new Date(schedule.project_start_date),
    criticalThreshold: schedule.critical_threshold,
  };

  const result = recalculateAll(engineInput);

  // 5. Persist results
  const patches = result.updatedTasks.map((p) => ({
    task_uid: p.task_uid,
    start_at: p.start_at?.toISOString() ?? null,
    finish_at: p.finish_at?.toISOString() ?? null,
    early_start: p.early_start?.toISOString() ?? null,
    early_finish: p.early_finish?.toISOString() ?? null,
    late_start: p.late_start?.toISOString() ?? null,
    late_finish: p.late_finish?.toISOString() ?? null,
    total_float_min: p.total_float_min,
    free_float_min: p.free_float_min,
    duration_minutes: p.duration_minutes,
    percent_complete: p.percent_complete,
    is_summary: p.is_summary,
    is_critical: p.is_critical,
  }));

  await tasksRepository.bulkUpdateEngineFields(patches);
  await dependenciesRepository.bulkUpdateDriving(result.drivingDependencies);

  return {
    affectedTaskUids: result.affectedTaskUids,
    patches,
    warnings: result.warnings,
  };
}

/**
 * Incremental recalculation from a single changed task.
 * Only recomputes the affected subgraph.
 */
export async function recalculateFromTask(
  taskUid: string
): Promise<RecalcServiceResult> {
  // Find the task to get its schedule
  const task = await tasksRepository.findByUid(taskUid);
  if (!task) throw new Error(`Task ${taskUid} not found`);

  const schedule = await schedulesRepository.findById(task.schedule_id);
  if (!schedule) throw new Error(`Schedule ${task.schedule_id} not found`);

  const [tasks, dependencies] = await Promise.all([
    tasksRepository.findBySchedule(task.schedule_id),
    dependenciesRepository.findBySchedule(task.schedule_id),
  ]);

  const [calendarData, calendarsById] = await Promise.all([
    loadCalendar(schedule.tenant_id, schedule.project_id, schedule.default_calendar_id),
    loadCalendarsById(schedule.tenant_id, schedule.project_id),
  ]);

  const engineInput: EngineInput = {
    tasks,
    dependencies,
    calendar: calendarData,
    calendarsById,
    projectStart: new Date(schedule.project_start_date),
    criticalThreshold: schedule.critical_threshold,
  };

  const result = engineRecalcFrom(taskUid, engineInput);

  // Persist only affected tasks
  const patches = result.updatedTasks.map((p) => ({
    task_uid: p.task_uid,
    start_at: p.start_at?.toISOString() ?? null,
    finish_at: p.finish_at?.toISOString() ?? null,
    early_start: p.early_start?.toISOString() ?? null,
    early_finish: p.early_finish?.toISOString() ?? null,
    late_start: p.late_start?.toISOString() ?? null,
    late_finish: p.late_finish?.toISOString() ?? null,
    total_float_min: p.total_float_min,
    free_float_min: p.free_float_min,
    duration_minutes: p.duration_minutes,
    percent_complete: p.percent_complete,
    is_summary: p.is_summary,
    is_critical: p.is_critical,
  }));

  await tasksRepository.bulkUpdateEngineFields(patches);
  await dependenciesRepository.bulkUpdateDriving(result.drivingDependencies);

  return {
    affectedTaskUids: result.affectedTaskUids,
    patches,
    warnings: result.warnings,
  };
}

// ── Internal helpers ───────────────────────────────────────────

async function loadCalendar(
  tenantId: string,
  projectId: string,
  defaultCalendarId: string | null
): Promise<CalendarData> {
  let calendar: Calendar | null = null;

  if (defaultCalendarId) {
    calendar = await calendarsRepository.findById(defaultCalendarId);
  }

  if (!calendar) {
    calendar = await calendarsRepository.findDefault(tenantId, projectId);
  }

  if (!calendar) {
    // No calendar exists — create default Standard
    calendar = await calendarsRepository.createDefaultStandard(tenantId, projectId);
  }

  return toCalendarData(calendar);
}

async function loadCalendarsById(
  tenantId: string,
  projectId: string
): Promise<Map<string, CalendarData>> {
  const calendars = await calendarsRepository.findByProject(tenantId, projectId);
  return new Map(calendars.map((calendar) => [calendar.id, toCalendarData(calendar)]));
}

function toCalendarData(calendar: Calendar): CalendarData {
  // BUG FIX (client report: "1d task spans 2–4 days", "0d task spans
  // 1 day"): the stored hours_per_day can disagree with the workweek's
  // real working minutes. e.g. windows 08:00–17:00 (9h) paired with
  // hours_per_day=8 — the engine treats "1d" as 480 min, but the
  // calendar window has 540 min available, so a task with a predecessor
  // mid-window spills 60 min into the next day. We always derive the
  // effective hours_per_day from the workweek so "1 day" = exactly one
  // calendar working day.
  const stored = Number(calendar.hours_per_day);
  const effective = computeEffectiveHoursPerDay(calendar.workweek, stored);
  return {
    workweek: calendar.workweek,
    holidays: calendar.holidays,
    exceptions: calendar.exceptions,
    hours_per_day: effective,
    timezone: calendar.timezone,
    allow_weekend_work: calendar.allow_weekend_work ?? false,
  };
}
