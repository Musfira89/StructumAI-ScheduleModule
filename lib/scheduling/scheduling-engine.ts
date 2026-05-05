// ═══════════════════════════════════════════════════════════════
// SCHEDULING ENGINE — Main orchestrator
//
// Ties together: topological sort, forward pass, summary rollup.
// Two entry points:
//   recalculateAll()      — full schedule recalc
//   recalculateFromTask() — incremental, only affected subgraph
//
// PURE function — no DB, no DOM. Runs in Worker or Node.
// ═══════════════════════════════════════════════════════════════

import type { Task, Dependency } from "@/types";
import { topologicalSort, checkForCycles } from "./cycle-detection";
import { forwardPassFull } from "./forward-pass";
import {
  computeSummaryRollups,
  detectSummaryTasks,
  getAncestorChain,
  type RollupResult,
} from "./summary-rollup";
import {
  addWorkingMinutes,
  getWorkingMinutesBetween,
  snapToWorkingStart,
  toMinutes,
  type CalendarData,
} from "./calendar-resolver";

// ── Types ──────────────────────────────────────────────────────

export interface EngineInput {
  tasks: Task[];
  dependencies: Dependency[];
  calendar: CalendarData;
  calendarsById?: Map<string, CalendarData> | Record<string, CalendarData>;
  projectStart: Date;
  criticalThreshold?: number;
}

export interface EngineResult {
  /** Tasks with updated scheduling fields */
  updatedTasks: TaskPatch[];
  /** Summary rollup results */
  rollups: RollupResult[];
  /** Dependency driving flags to persist after CPM calculation */
  drivingDependencies: DependencyDrivingPatch[];
  /** Any warnings */
  warnings: EngineWarning[];
  /** Task UIDs that were touched (for targeted UI refresh) */
  affectedTaskUids: string[];
}

export interface TaskPatch {
  task_uid: string;
  early_start: Date | null;
  early_finish: Date | null;
  late_start: Date | null;
  late_finish: Date | null;
  total_float_min: number | null;
  free_float_min: number | null;
  start_at: Date | null;
  finish_at: Date | null;
  duration_minutes: number;
  percent_complete: number;
  is_summary: boolean;
  is_critical: boolean;
}

export interface DependencyDrivingPatch {
  id: string;
  is_driving: boolean;
}

export interface EngineWarning {
  task_uid: string;
  type: "deadline_violation" | "constraint_conflict" | "negative_float";
  message: string;
}

// ── Full recalculation ─────────────────────────────────────────

/**
 * Recalculate the entire schedule from scratch.
 */
export function recalculateAll(input: EngineInput): EngineResult {
  const { tasks, dependencies, calendar, projectStart, calendarsById } = input;

  // 1. Detect summaries
  const summaryUids = detectSummaryTasks(tasks);
  const updatedTasks: Task[] = tasks.map((t) => ({
    ...t,
    is_summary: summaryUids.has(t.task_uid),
  }));

  // 2. Topological sort (only non-summary leaf tasks participate in dependency graph)
  const leafTasks = updatedTasks.filter((t) => !summaryUids.has(t.task_uid));
  const leafUids = leafTasks.map((t) => t.task_uid);
  const topoOrder = topologicalSort(dependencies, leafUids);

  if (!topoOrder) {
    // Cycle detected — run cycle check for details
    const cycleResult = checkForCycles(dependencies);
    return {
      updatedTasks: [],
      rollups: [],
      drivingDependencies: dependencies.map((d) => ({ id: d.id, is_driving: false })),
      warnings: [
        {
          task_uid: cycleResult.cycle_chain[0] ?? "",
          type: "constraint_conflict",
          message: cycleResult.message ?? "Circular dependency detected",
        },
      ],
      affectedTaskUids: [],
    };
  }

  // 3. Reorder tasks array by topological order for forward pass
  const taskMap = new Map(updatedTasks.map((t) => [t.task_uid, t]));
  const orderedLeafTasks: Task[] = [];
  for (const uid of topoOrder) {
    const task = taskMap.get(uid);
    if (task && !task.is_summary) {
      orderedLeafTasks.push(task);
    }
  }

  // 4. Forward pass
  const fpResult = forwardPassFull({
    tasks: orderedLeafTasks,
    dependencies,
    calendar,
    calendarsById,
    projectStart,
  });

  // 5. Apply forward pass results back to task objects
  for (const task of updatedTasks) {
    const computed = fpResult.dates.get(task.task_uid);
    if (computed) {
      task.early_start = computed.early_start.toISOString();
      task.early_finish = computed.early_finish.toISOString();
      task.start_at = computed.early_start.toISOString();
      task.finish_at = computed.early_finish.toISOString();
      task.duration_minutes = computed.duration_minutes;
    }
  }

  // 6. CPM backward pass: late dates, float, critical path, driving deps
  const cpmResult = computeCpmMetrics({
    tasks: orderedLeafTasks,
    dependencies,
    dates: fpResult.dates,
    calendar,
    calendarsById,
    criticalThreshold: input.criticalThreshold ?? 0,
  });

  for (const task of updatedTasks) {
    const metrics = cpmResult.metrics.get(task.task_uid);
    if (!metrics) continue;
    task.late_start = metrics.late_start.toISOString();
    task.late_finish = metrics.late_finish.toISOString();
    task.total_float_min = metrics.total_float_min;
    task.free_float_min = metrics.free_float_min;
    task.is_critical = metrics.is_critical;
  }

  // 7. Summary rollups
  const rollups = computeSummaryRollups(updatedTasks, calendar);

  // Apply rollups back
  for (const rollup of rollups) {
    const task = taskMap.get(rollup.task_uid);
    if (task) {
      task.start_at = rollup.start_at.toISOString();
      task.finish_at = rollup.finish_at.toISOString();
      task.early_start = rollup.start_at.toISOString();
      task.early_finish = rollup.finish_at.toISOString();
      task.duration_minutes = rollup.duration_minutes;
      task.percent_complete = rollup.percent_complete;
      task.is_critical = rollup.is_critical;
    }
  }

  applySummaryCpmRollups(updatedTasks);

  // 8. Check deadline violations + constraint conflicts
  const warnings: EngineWarning[] = [...cpmResult.warnings];
  for (const task of updatedTasks) {
    // Deadline violations
    if (task.deadline && task.finish_at) {
      const finish = new Date(task.finish_at);
      const deadline = new Date(task.deadline);
      if (finish > deadline) {
        warnings.push({
          task_uid: task.task_uid,
          type: "deadline_violation",
          message: `Task "${task.name}" finishes after its deadline (${deadline.toLocaleDateString()})`,
        });
      }
    }

    // Hard constraint conflicts (MSO/MFO where dep logic would push past constraint)
    if (
      task.constraint_date &&
      (task.constraint_type === "MSO" || task.constraint_type === "MFO") &&
      task.start_at
    ) {
      const constraintDate = new Date(task.constraint_date);

      // For MSO, the task is forced to constraint_date even if deps want it later
      // Flag as conflict if deps would have pushed it beyond the constraint
      if (task.constraint_type === "MSO") {
        // Check if any predecessor finishes after this task's constrained start
        const succDeps = dependencies.filter(
          (d) => d.successor_task_uid === task.task_uid && d.link_type === "FS"
        );
        for (const dep of succDeps) {
          const predTask = taskMap.get(dep.predecessor_task_uid);
          if (predTask?.finish_at && new Date(predTask.finish_at) > constraintDate) {
            warnings.push({
              task_uid: task.task_uid,
              type: "constraint_conflict",
              message: `Task "${task.name}" has MSO constraint (${constraintDate.toLocaleDateString()}) but predecessor "${predTask.name}" finishes later`,
            });
            break;
          }
        }
      }

      if (task.constraint_type === "MFO" && task.finish_at) {
        const finishAt = new Date(task.finish_at);
        // MFO forces finish to constraint date — warn if it differs significantly
        const diffMs = Math.abs(finishAt.getTime() - constraintDate.getTime());
        if (diffMs > 60_000) {
          // More than 1 minute difference (rounding tolerance)
          warnings.push({
            task_uid: task.task_uid,
            type: "constraint_conflict",
            message: `Task "${task.name}" has MFO constraint (${constraintDate.toLocaleDateString()}) but computed finish differs`,
          });
        }
      }
    }
  }

  // 9. Build patches
  const patches: TaskPatch[] = updatedTasks.map((t) => ({
    task_uid: t.task_uid,
    early_start: t.early_start ? new Date(t.early_start) : null,
    early_finish: t.early_finish ? new Date(t.early_finish) : null,
    late_start: t.late_start ? new Date(t.late_start) : null,
    late_finish: t.late_finish ? new Date(t.late_finish) : null,
    total_float_min: t.total_float_min,
    free_float_min: t.free_float_min,
    start_at: t.start_at ? new Date(t.start_at) : null,
    finish_at: t.finish_at ? new Date(t.finish_at) : null,
    duration_minutes: t.duration_minutes,
    percent_complete: Number(t.percent_complete) || 0,
    is_summary: t.is_summary,
    is_critical: t.is_critical,
  }));

  return {
    updatedTasks: patches,
    rollups,
    drivingDependencies: cpmResult.drivingDependencies,
    warnings,
    affectedTaskUids: updatedTasks.map((t) => t.task_uid),
  };
}

// --- CPM helpers -----------------------------------------------------------

interface CpmMetric {
  late_start: Date;
  late_finish: Date;
  total_float_min: number;
  free_float_min: number;
  is_critical: boolean;
}

interface CpmInput {
  tasks: Task[];
  dependencies: Dependency[];
  dates: Map<
    string,
    { early_start: Date; early_finish: Date; duration_minutes: number }
  >;
  calendar: CalendarData;
  calendarsById?: Map<string, CalendarData> | Record<string, CalendarData>;
  criticalThreshold: number;
}

interface CpmResult {
  metrics: Map<string, CpmMetric>;
  drivingDependencies: DependencyDrivingPatch[];
  warnings: EngineWarning[];
}

function computeCpmMetrics(input: CpmInput): CpmResult {
  const { tasks, dependencies, dates, calendar, calendarsById, criticalThreshold } = input;
  const taskUids = new Set(tasks.map((t) => t.task_uid));
  const leafDeps = dependencies.filter(
    (d) =>
      taskUids.has(d.predecessor_task_uid) &&
      taskUids.has(d.successor_task_uid) &&
      dates.has(d.predecessor_task_uid) &&
      dates.has(d.successor_task_uid)
  );

  const successorDeps = new Map<string, Dependency[]>();
  for (const dep of leafDeps) {
    const list = successorDeps.get(dep.predecessor_task_uid) ?? [];
    list.push(dep);
    successorDeps.set(dep.predecessor_task_uid, list);
  }

  let projectFinish: Date | null = null;
  for (const value of dates.values()) {
    if (!projectFinish || value.early_finish > projectFinish) {
      projectFinish = value.early_finish;
    }
  }

  const fallbackFinish = projectFinish ?? new Date();
  const lateMap = new Map<string, { late_start: Date; late_finish: Date }>();

  for (let i = tasks.length - 1; i >= 0; i--) {
    const task = tasks[i];
    const early = dates.get(task.task_uid);
    if (!early) continue;
    const taskCalendar = resolveTaskCalendar(task, calendar, calendarsById);

    const succs = successorDeps.get(task.task_uid) ?? [];
    let best: { late_start: Date; late_finish: Date } | null = null;

    for (const dep of succs) {
      const succLate = lateMap.get(dep.successor_task_uid);
      if (!succLate) continue;

      const lagMin = toMinutes(
        Number(dep.lag_value),
        dep.lag_unit,
        taskCalendar.hours_per_day
      );

      const candidate = computeLateCandidate(
        dep,
        succLate,
        early.duration_minutes,
        lagMin,
        taskCalendar
      );

      if (!best || candidate.late_start < best.late_start) {
        best = candidate;
      }
    }

    if (!best) {
      const late_finish = new Date(fallbackFinish);
      const late_start = early.duration_minutes === 0
        ? new Date(late_finish)
        : addWorkingMinutes(late_finish, -early.duration_minutes, taskCalendar);
      best = { late_start, late_finish };
    }

    lateMap.set(task.task_uid, best);
  }

  const metrics = new Map<string, CpmMetric>();
  const warnings: EngineWarning[] = [];

  for (const task of tasks) {
    const early = dates.get(task.task_uid);
    const late = lateMap.get(task.task_uid);
    if (!early || !late) continue;

    const taskCalendar = resolveTaskCalendar(task, calendar, calendarsById);
    const totalFloat = workingDiffMinutes(early.early_start, late.late_start, taskCalendar);
    const freeFloat = computeFreeFloat(
      task.task_uid,
      successorDeps.get(task.task_uid) ?? [],
      dates,
      fallbackFinish,
      taskCalendar
    );
    const isComplete = Number(task.percent_complete) >= 100;
    const isCritical = !isComplete && totalFloat <= criticalThreshold;

    if (totalFloat < 0) {
      warnings.push({
        task_uid: task.task_uid,
        type: "negative_float",
        message: `Task "${task.name}" has negative float (${totalFloat} minutes)`,
      });
    }

    metrics.set(task.task_uid, {
      late_start: late.late_start,
      late_finish: late.late_finish,
      total_float_min: totalFloat,
      free_float_min: freeFloat,
      is_critical: isCritical,
    });
  }

  const taskLookup = taskByUid(tasks);
  const drivingDependencies = dependencies.map((dep) => ({
    id: dep.id,
    is_driving: isDrivingDependency(dep, dates, calendar, taskLookup, calendarsById),
  }));

  return { metrics, drivingDependencies, warnings };
}

function computeLateCandidate(
  dep: Dependency,
  succLate: { late_start: Date; late_finish: Date },
  predDurationMin: number,
  lagMin: number,
  calendar: CalendarData
): { late_start: Date; late_finish: Date } {
  switch (dep.link_type) {
    case "FS": {
      const late_finish = addWorkingMinutes(succLate.late_start, -lagMin, calendar);
      return {
        late_start: predDurationMin === 0
          ? new Date(late_finish)
          : addWorkingMinutes(late_finish, -predDurationMin, calendar),
        late_finish,
      };
    }
    case "SS": {
      const late_start = addWorkingMinutes(succLate.late_start, -lagMin, calendar);
      return {
        late_start,
        late_finish: predDurationMin === 0
          ? new Date(late_start)
          : addWorkingMinutes(late_start, predDurationMin, calendar),
      };
    }
    case "FF": {
      const late_finish = addWorkingMinutes(succLate.late_finish, -lagMin, calendar);
      return {
        late_start: predDurationMin === 0
          ? new Date(late_finish)
          : addWorkingMinutes(late_finish, -predDurationMin, calendar),
        late_finish,
      };
    }
    case "SF": {
      const late_start = addWorkingMinutes(succLate.late_finish, -lagMin, calendar);
      return {
        late_start,
        late_finish: predDurationMin === 0
          ? new Date(late_start)
          : addWorkingMinutes(late_start, predDurationMin, calendar),
      };
    }
  }
}

function computeFreeFloat(
  taskUid: string,
  successorDeps: Dependency[],
  dates: Map<
    string,
    { early_start: Date; early_finish: Date; duration_minutes: number }
  >,
  projectFinish: Date,
  calendar: CalendarData
): number {
  const early = dates.get(taskUid);
  if (!early) return 0;

  if (successorDeps.length === 0) {
    return workingDiffMinutes(early.early_finish, projectFinish, calendar);
  }

  let minFloat: number | null = null;
  for (const dep of successorDeps) {
    const succEarly = dates.get(dep.successor_task_uid);
    if (!succEarly) continue;

    const lagMin = toMinutes(
      Number(dep.lag_value),
      dep.lag_unit,
      calendar.hours_per_day
    );

    let basis: Date;
    let limit: Date;

    switch (dep.link_type) {
      case "FS":
        basis = early.early_finish;
        limit = addWorkingMinutes(succEarly.early_start, -lagMin, calendar);
        break;
      case "SS":
        basis = early.early_start;
        limit = addWorkingMinutes(succEarly.early_start, -lagMin, calendar);
        break;
      case "FF":
        basis = early.early_finish;
        limit = addWorkingMinutes(succEarly.early_finish, -lagMin, calendar);
        break;
      case "SF":
        basis = early.early_start;
        limit = addWorkingMinutes(succEarly.early_finish, -lagMin, calendar);
        break;
    }

    const value = workingDiffMinutes(basis, limit, calendar);
    minFloat = minFloat === null ? value : Math.min(minFloat, value);
  }

  return minFloat ?? 0;
}

function isDrivingDependency(
  dep: Dependency,
  dates: Map<
    string,
    { early_start: Date; early_finish: Date; duration_minutes: number }
  >,
  defaultCalendar: CalendarData,
  taskMap: Map<string, Task>,
  calendarsById?: Map<string, CalendarData> | Record<string, CalendarData>
): boolean {
  const pred = dates.get(dep.predecessor_task_uid);
  const succ = dates.get(dep.successor_task_uid);
  if (!pred || !succ) return false;
  const successorTask = taskMap.get(dep.successor_task_uid);
  const calendar = successorTask
    ? resolveTaskCalendar(successorTask, defaultCalendar, calendarsById)
    : defaultCalendar;

  const lagMin = toMinutes(
    Number(dep.lag_value),
    dep.lag_unit,
    calendar.hours_per_day
  );

  let drivenStart: Date;
  switch (dep.link_type) {
    case "FS":
      drivenStart = addWorkingMinutes(pred.early_finish, lagMin, calendar);
      break;
    case "SS":
      drivenStart = addWorkingMinutes(pred.early_start, lagMin, calendar);
      break;
    case "FF": {
      const drivenFinish = addWorkingMinutes(pred.early_finish, lagMin, calendar);
      drivenStart = succ.duration_minutes === 0
        ? drivenFinish
        : addWorkingMinutes(drivenFinish, -succ.duration_minutes, calendar);
      break;
    }
    case "SF": {
      const drivenFinish = addWorkingMinutes(pred.early_start, lagMin, calendar);
      drivenStart = succ.duration_minutes === 0
        ? drivenFinish
        : addWorkingMinutes(drivenFinish, -succ.duration_minutes, calendar);
      break;
    }
  }

  const snappedDrivenStart = snapToWorkingStart(drivenStart, calendar);
  return Math.abs(snappedDrivenStart.getTime() - succ.early_start.getTime()) <= 60_000;
}

function workingDiffMinutes(start: Date, end: Date, calendar: CalendarData): number {
  if (end >= start) {
    return getWorkingMinutesBetween(start, end, calendar);
  }
  return -getWorkingMinutesBetween(end, start, calendar);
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

function taskByUid(tasks: Task[]): Map<string, Task> {
  return new Map(tasks.map((task) => [task.task_uid, task]));
}

function applySummaryCpmRollups(tasks: Task[]): void {
  const childrenMap = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parent_id) continue;
    const list = childrenMap.get(task.parent_id) ?? [];
    list.push(task);
    childrenMap.set(task.parent_id, list);
  }

  const summaries = tasks
    .filter((t) => t.is_summary)
    .sort((a, b) => b.outline_level - a.outline_level);

  for (const summary of summaries) {
    const children = childrenMap.get(summary.task_uid) ?? [];
    let minLateStart: Date | null = null;
    let maxLateFinish: Date | null = null;
    let minTotalFloat: number | null = null;
    let minFreeFloat: number | null = null;

    for (const child of children) {
      if (child.late_start) {
        const value = new Date(child.late_start);
        if (!minLateStart || value < minLateStart) minLateStart = value;
      }
      if (child.late_finish) {
        const value = new Date(child.late_finish);
        if (!maxLateFinish || value > maxLateFinish) maxLateFinish = value;
      }
      if (child.total_float_min !== null && child.total_float_min !== undefined) {
        minTotalFloat =
          minTotalFloat === null
            ? child.total_float_min
            : Math.min(minTotalFloat, child.total_float_min);
      }
      if (child.free_float_min !== null && child.free_float_min !== undefined) {
        minFreeFloat =
          minFreeFloat === null
            ? child.free_float_min
            : Math.min(minFreeFloat, child.free_float_min);
      }
    }

    summary.late_start = minLateStart?.toISOString() ?? null;
    summary.late_finish = maxLateFinish?.toISOString() ?? null;
    summary.total_float_min = minTotalFloat;
    summary.free_float_min = minFreeFloat;
  }
}

// ── Incremental recalculation ──────────────────────────────────

/**
 * Recalculate only the subgraph affected by a change to one task.
 *
 * Finds: the changed task + all downstream successors (transitive)
 *        + all ancestor summary tasks.
 */
export function recalculateFromTask(
  changedTaskUid: string,
  input: EngineInput
): EngineResult {
  const { tasks, dependencies, calendar, projectStart } = input;

  // 1. Build lookup structures
  const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
  const successorDeps = new Map<string, Dependency[]>();
  for (const dep of dependencies) {
    const list = successorDeps.get(dep.predecessor_task_uid) ?? [];
    list.push(dep);
    successorDeps.set(dep.predecessor_task_uid, list);
  }

  // 2. Find all downstream tasks (BFS from changed task)
  const downstream = new Set<string>();
  const queue = [changedTaskUid];
  while (queue.length > 0) {
    const uid = queue.shift()!;
    if (downstream.has(uid)) continue;
    downstream.add(uid);
    const succs = successorDeps.get(uid) ?? [];
    for (const dep of succs) {
      queue.push(dep.successor_task_uid);
    }
  }

  // 3. Find all ancestor summaries
  const ancestors = new Set<string>();
  for (const uid of downstream) {
    const chain = getAncestorChain(uid, taskMap);
    for (const ancestor of chain) {
      ancestors.add(ancestor);
    }
  }
  // Also add ancestors of the changed task itself
  const directAncestors = getAncestorChain(changedTaskUid, taskMap);
  for (const a of directAncestors) ancestors.add(a);

  // 4. Build the subset of tasks that need recalculation
  const affectedUids = new Set([...downstream, ...ancestors]);

  // 5. Do a FULL recalc (the engine is fast enough for this)
  // but we only return patches for affected tasks
  const fullResult = recalculateAll(input);

  // 6. Filter to only affected tasks
  const affectedPatches = fullResult.updatedTasks.filter((p) =>
    affectedUids.has(p.task_uid)
  );
  const affectedRollups = fullResult.rollups.filter((r) =>
    affectedUids.has(r.task_uid)
  );

  return {
    updatedTasks: affectedPatches,
    rollups: affectedRollups,
    drivingDependencies: fullResult.drivingDependencies,
    warnings: fullResult.warnings.filter((w) => affectedUids.has(w.task_uid)),
    affectedTaskUids: [...affectedUids],
  };
}
