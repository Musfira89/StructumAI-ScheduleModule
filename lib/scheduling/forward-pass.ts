// ═══════════════════════════════════════════════════════════════
// FORWARD PASS — Early Start / Early Finish calculation
//
// Given tasks in topological order and their dependencies,
// compute ES and EF for every task from project_start_date.
//
// Constraint enforcement (applied after dependency-driven dates):
//   ASAP  — no constraint (default)
//   SNET  — Start No Earlier Than: ES = max(driven, constraint_date)
//   FNET  — Finish No Earlier Than: derive ES so EF >= constraint_date
//   MSO   — Must Start On: ES = constraint_date (hard)
//   MFO   — Must Finish On: derive ES so EF = constraint_date (hard)
//
// PURE function — no DB, no DOM. Runs in Worker or Node.
// ═══════════════════════════════════════════════════════════════

import type { Task, Dependency, LagUnit, ConstraintType } from "@/types";
import {
  addWorkingMinutes,
  snapToWorkingStart,
  snapToWorkingEnd,
  snapForwardToWindowStart,
  toMinutes,
  type CalendarData,
} from "./calendar-resolver";

export interface ForwardPassInput {
  /** Tasks in topological order (predecessors before successors) */
  tasks: Task[];
  /** All dependencies in this schedule */
  dependencies: Dependency[];
  /** Default schedule calendar */
  calendar: CalendarData;
  /** Optional task-level calendar lookup */
  calendarsById?: Map<string, CalendarData> | Record<string, CalendarData>;
  /** Project start date */
  projectStart: Date;
}

export interface ForwardPassResult {
  /** Map of task_uid → computed { early_start, early_finish } */
  dates: Map<
    string,
    { early_start: Date; early_finish: Date; duration_minutes: number }
  >;
}

/**
 * Run the forward pass.
 *
 * For each task (in topological order):
 *   1. If no predecessors → ES = project start
 *   2. If predecessors → ES = max date driven by each predecessor+relationship
 *   3. EF = ES + duration (working time)
 *   4. Milestones: EF = ES (zero duration)
 *   5. Summary tasks: skipped here — handled by summary-rollup after forward pass
 */
export function forwardPass(input: ForwardPassInput): ForwardPassResult {
  const { tasks, dependencies, calendar, projectStart } = input;

  // Build successor lookup: predecessor_uid → Dependency[]
  const predMap = new Map<string, Dependency[]>();
  for (const dep of dependencies) {
    const list = predMap.get(dep.successor_task_uid) ?? [];
    list.push(dep);
    predMap.set(dep.successor_task_uid, list);
  }

  const dates = new Map<
    string,
    { early_start: Date; early_finish: Date; duration_minutes: number }
  >();

  const snappedProjectStart = snapToWorkingStart(projectStart, calendar);

  for (const task of tasks) {
    // Skip summary tasks — their dates come from children
    if (task.is_summary) continue;

    const preds = predMap.get(task.task_uid) ?? [];
    let es: Date;

    if (preds.length === 0) {
      // No predecessors — start at project start
      es = new Date(snappedProjectStart);
    } else {
      // Compute driven date from each predecessor, take the latest
      es = new Date(0); // epoch — will be overwritten

      for (const dep of preds) {
        const predDates = dates.get(dep.predecessor_task_uid);
        if (!predDates) {
          // Predecessor not yet computed (shouldn't happen in topo order)
          // Fall back to project start
          continue;
        }

        const drivenDate = computeDrivenDate(
          dep,
          predDates.early_start,
          predDates.early_finish,
          calendar
        );

        if (drivenDate > es) {
          es = drivenDate;
        }
      }

      // If no valid predecessor produced a date, use project start
      if (es.getTime() === 0) {
        es = new Date(snappedProjectStart);
      }
    }

    // Snap ES to working time
    es = snapToWorkingStart(es, calendar);

    // Calculate EF
    const durationMin = task.is_milestone ? 0 : task.duration_minutes;
    let ef: Date;

    if (durationMin === 0) {
      ef = new Date(es);
    } else {
      ef = addWorkingMinutes(es, durationMin, calendar);
    }

    dates.set(task.task_uid, {
      early_start: es,
      early_finish: ef,
      duration_minutes: durationMin,
    });
  }

  return { dates };
}

/**
 * Compute the date that a dependency drives the successor to.
 *
 * Returns the earliest possible start (for FS/SS) or the date from which
 * start is derived (for FF/SF).
 *
 * FS: successor starts after predecessor finishes + lag
 * SS: successor starts after predecessor starts + lag
 * FF: successor finishes after predecessor finishes + lag → derive start
 * SF: successor finishes after predecessor starts + lag → derive start
 */
function computeDrivenDate(
  dep: Dependency,
  predES: Date,
  predEF: Date,
  calendar: CalendarData
): Date {
  const lagMinutes = toMinutes(
    Number(dep.lag_value),
    dep.lag_unit as LagUnit,
    calendar.hours_per_day
  );

  switch (dep.link_type) {
    case "FS": {
      // Successor start = predecessor finish + lag
      return addWorkingMinutes(predEF, lagMinutes, calendar);
    }
    case "SS": {
      // Successor start = predecessor start + lag
      return addWorkingMinutes(predES, lagMinutes, calendar);
    }
    case "FF": {
      // Successor finish = predecessor finish + lag
      // We return this as the "driven finish" — the caller will need to
      // derive ES from EF - duration. For forward pass, we return the
      // driven finish date, and the main loop handles it.
      // Actually, for forward pass simplicity, we compute the successor's
      // start by: driven_finish = predEF + lag, then ES = driven_finish - successor_duration.
      // But we don't know successor duration here. So we return the driven_finish
      // and let the caller handle it.
      // REVISED: Return the driven date directly. The main loop will take max.
      // For FF, this represents the driven finish. We need the main loop to
      // handle FF specially.
      return addWorkingMinutes(predEF, lagMinutes, calendar);
    }
    case "SF": {
      // Successor finish = predecessor start + lag
      return addWorkingMinutes(predES, lagMinutes, calendar);
    }
    default:
      return predEF;
  }
}

/**
 * Enhanced forward pass that correctly handles FF/SF link types
 * AND constraint enforcement (ASAP, SNET, FNET, MSO, MFO).
 *
 * Two-phase per task:
 *   Phase A: Compute driven start from FS/SS predecessors
 *   Phase B: Compute driven finish from FF/SF predecessors
 *   Phase C: Apply constraint enforcement
 *   Final ES = result of constraint logic applied to max(A, B)
 */
export function forwardPassFull(input: ForwardPassInput): ForwardPassResult {
  const { tasks, dependencies, calendar, calendarsById, projectStart } = input;

  const predMap = new Map<string, Dependency[]>();
  for (const dep of dependencies) {
    const list = predMap.get(dep.successor_task_uid) ?? [];
    list.push(dep);
    predMap.set(dep.successor_task_uid, list);
  }

  const dates = new Map<
    string,
    { early_start: Date; early_finish: Date; duration_minutes: number }
  >();

  for (const task of tasks) {
    if (task.is_summary) continue;

    const preds = predMap.get(task.task_uid) ?? [];
    const taskCalendar = resolveTaskCalendar(task, calendar, calendarsById);
    const snappedProjectStart = snapToWorkingStart(projectStart, taskCalendar);
    const durationMin = task.is_milestone ? 0 : task.duration_minutes;

    // ── Step 1: Compute dependency-driven ES ──────────────────
    let depDrivenES: Date;

    if (preds.length === 0) {
      depDrivenES = new Date(snappedProjectStart);
    } else {
      // Phase A: driven START dates (from FS and SS)
      let latestStart = new Date(0);
      let hasStartDriver = false;

      // Phase B: driven FINISH dates (from FF and SF)
      let latestFinish = new Date(0);
      let hasFinishDriver = false;

      for (const dep of preds) {
        const predDates = dates.get(dep.predecessor_task_uid);
        if (!predDates) continue;

        const lagMin = toMinutes(
          Number(dep.lag_value),
          dep.lag_unit as LagUnit,
          taskCalendar.hours_per_day
        );

        switch (dep.link_type) {
          case "FS": {
            const driven = addWorkingMinutes(predDates.early_finish, lagMin, taskCalendar);
            if (!hasStartDriver || driven > latestStart) {
              latestStart = driven;
              hasStartDriver = true;
            }
            break;
          }
          case "SS": {
            const driven = addWorkingMinutes(predDates.early_start, lagMin, taskCalendar);
            if (!hasStartDriver || driven > latestStart) {
              latestStart = driven;
              hasStartDriver = true;
            }
            break;
          }
          case "FF": {
            const drivenFinish = addWorkingMinutes(predDates.early_finish, lagMin, taskCalendar);
            if (!hasFinishDriver || drivenFinish > latestFinish) {
              latestFinish = drivenFinish;
              hasFinishDriver = true;
            }
            break;
          }
          case "SF": {
            const drivenFinish = addWorkingMinutes(predDates.early_start, lagMin, taskCalendar);
            if (!hasFinishDriver || drivenFinish > latestFinish) {
              latestFinish = drivenFinish;
              hasFinishDriver = true;
            }
            break;
          }
        }
      }

      // Derive ES from finish-driven constraints
      let finishDrivenStart = new Date(0);
      if (hasFinishDriver && durationMin > 0) {
        finishDrivenStart = addWorkingMinutes(latestFinish, -durationMin, taskCalendar);
      } else if (hasFinishDriver && durationMin === 0) {
        finishDrivenStart = latestFinish;
      }

      // Final dependency-driven ES = max of all drivers
      if (hasStartDriver && hasFinishDriver) {
        depDrivenES = latestStart > finishDrivenStart ? latestStart : finishDrivenStart;
      } else if (hasStartDriver) {
        depDrivenES = latestStart;
      } else if (hasFinishDriver) {
        depDrivenES = finishDrivenStart;
      } else {
        depDrivenES = new Date(snappedProjectStart);
      }
    }

    // ── Step 2: Apply constraint enforcement ──────────────────
    let es = applyConstraint(
      depDrivenES,
      durationMin,
      task.constraint_type as ConstraintType,
      task.constraint_date ? new Date(task.constraint_date) : null,
      taskCalendar
    );

    // ── Step 3: Snap to a clean window boundary ───────────────
    //
    // BUG FIX (2026-05-25, "1d shows as 2d"):
    //   When a predecessor finishes mid-window (e.g. noon), the
    //   successor was inheriting that mid-window start and spilling
    //   the rest of its work into the next day. Result: a "1d" task
    //   visually spanned two calendar columns.
    //
    //   We now snap dependency-driven starts FORWARD to the next
    //   working window's beginning, so each task starts on a clean
    //   morning boundary and a 1-day task fits in one column.
    //
    //   Exceptions:
    //     - Milestones (duration 0) MUST sit exactly at their driven
    //       moment — they represent an instant, not a workday.
    //     - Tasks with a hard MSO/MFO constraint MUST honour the
    //       user's explicit pin; we only snap when ASAP/SNET/FNET
    //       left the date mid-window OR there was no constraint.
    const ct = task.constraint_type as ConstraintType | undefined;
    const isHardPin = ct === "MSO" || ct === "MFO";
    if (durationMin > 0 && !isHardPin && preds.length > 0) {
      es = snapForwardToWindowStart(es, taskCalendar);
    } else {
      es = snapToWorkingStart(es, taskCalendar);
    }

    const ef = durationMin === 0
      ? new Date(es)
      : addWorkingMinutes(es, durationMin, taskCalendar);

    dates.set(task.task_uid, {
      early_start: es,
      early_finish: ef,
      duration_minutes: durationMin,
    });
  }

  return { dates };
}

function resolveTaskCalendar(
  task: Task,
  defaultCalendar: CalendarData,
  calendarsById?: Map<string, CalendarData> | Record<string, CalendarData>
): CalendarData {
  let cal = defaultCalendar;
  if (task.calendar_id && calendarsById) {
    if (calendarsById instanceof Map) {
      cal = calendarsById.get(task.calendar_id) ?? defaultCalendar;
    } else {
      cal = calendarsById[task.calendar_id] ?? defaultCalendar;
    }
  }

  // Per-task weekend overrides — apply sat/sun independently.
  // weekend_work_override (legacy) enables both; sat_work_override /
  // sun_work_override (new) enable each day separately.
  const overrideSat = task.sat_work_override || task.weekend_work_override;
  const overrideSun = task.sun_work_override || task.weekend_work_override;

  if (overrideSat || overrideSun) {
    const monWindows = cal.workweek.mon ?? [];
    const newWorkweek = { ...cal.workweek };
    if (overrideSat && (!cal.workweek.sat || cal.workweek.sat.length === 0)) {
      newWorkweek.sat = monWindows;
    }
    if (overrideSun && (!cal.workweek.sun || cal.workweek.sun.length === 0)) {
      newWorkweek.sun = monWindows;
    }
    return {
      ...cal,
      workweek: newWorkweek,
      allow_weekend_work:
        Boolean(cal.allow_weekend_work) || Boolean(task.weekend_work_override),
    };
  }

  return cal;
}

// ── Constraint enforcement ────────────────────────────────────

/**
 * Apply a scheduling constraint to the dependency-driven early start.
 *
 * Constraint types (matching MS Project behavior):
 *
 *   ASAP  — As Soon As Possible (no constraint, default)
 *   SNET  — Start No Earlier Than: ES = max(driven_start, constraint_date)
 *   FNET  — Finish No Earlier Than: if driven EF < constraint_date,
 *           push ES forward so that EF >= constraint_date
 *   MSO   — Must Start On: ES = constraint_date (hard override)
 *   MFO   — Must Finish On: derive ES so EF = constraint_date (hard override)
 */
function applyConstraint(
  drivenES: Date,
  durationMin: number,
  constraintType: ConstraintType | undefined,
  constraintDate: Date | null,
  calendar: CalendarData
): Date {
  // No constraint or ASAP — return as-is
  if (!constraintType || constraintType === "ASAP" || !constraintDate) {
    return drivenES;
  }

  const snappedConstraint = snapToWorkingStart(constraintDate, calendar);

  switch (constraintType) {
    case "SNET": {
      // Start No Earlier Than: take the later of driven vs constraint
      return drivenES >= snappedConstraint ? drivenES : snappedConstraint;
    }

    case "FNET": {
      // Finish No Earlier Than: derive the ES that produces EF >= constraint_date
      // For finish constraints, snap to the end of a working window (backward)
      const snappedFinish = snapToWorkingEnd(constraintDate, calendar);
      const drivenEF = durationMin === 0
        ? new Date(drivenES)
        : addWorkingMinutes(drivenES, durationMin, calendar);

      if (drivenEF >= snappedFinish) {
        // Already satisfies FNET
        return drivenES;
      }

      // Push ES forward so that EF = constraint_date
      if (durationMin === 0) {
        // Milestone: ES = EF = constraint date
        return snappedFinish;
      }
      // ES = constraint_date - duration (backward)
      return addWorkingMinutes(snappedFinish, -durationMin, calendar);
    }

    case "MSO": {
      // Must Start On: hard — ES = constraint_date regardless of dependencies
      return snappedConstraint;
    }

    case "MFO": {
      // Must Finish On: hard — derive ES so EF = constraint_date
      // For finish constraints, snap to the end of a working window (backward)
      const snappedMfoFinish = snapToWorkingEnd(constraintDate, calendar);
      if (durationMin === 0) {
        return snappedMfoFinish;
      }
      return addWorkingMinutes(snappedMfoFinish, -durationMin, calendar);
    }

    default:
      return drivenES;
  }
}
