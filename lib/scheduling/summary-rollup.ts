// ═══════════════════════════════════════════════════════════════
// SUMMARY ROLL-UP — Parent task aggregation
//
// Summary task values are ALWAYS derived from children:
//   start_at   = MIN(child.early_start)
//   finish_at  = MAX(child.early_finish)
//   duration   = working minutes between start and finish
//   % complete = weighted average by child duration
//   is_critical = true if ANY child is critical
//
// PURE function — no DB, no DOM.
// ═══════════════════════════════════════════════════════════════

import type { Task } from "@/types";
import {
  getWorkingMinutesBetween,
  type CalendarData,
} from "./calendar-resolver";

export interface RollupResult {
  task_uid: string;
  start_at: Date;
  finish_at: Date;
  duration_minutes: number;
  percent_complete: number;
  is_critical: boolean;
}

/**
 * Compute roll-ups for all summary tasks in the schedule.
 *
 * Must be called AFTER the forward pass has populated early_start/early_finish
 * on all leaf tasks.
 *
 * @param tasks       All tasks in the schedule (with updated dates on leaves)
 * @param calendar    Working-time calendar
 * @returns           Array of RollupResult for each summary task
 */
export function computeSummaryRollups(
  tasks: Task[],
  calendar: CalendarData
): RollupResult[] {
  // Build parent → children map
  const childrenMap = new Map<string, Task[]>();
  for (const task of tasks) {
    if (task.parent_id) {
      const siblings = childrenMap.get(task.parent_id) ?? [];
      siblings.push(task);
      childrenMap.set(task.parent_id, siblings);
    }
  }

  const results: RollupResult[] = [];

  // Process bottom-up: deepest summaries first
  // Sort summary tasks by outline_level descending so inner summaries
  // are computed before their parents
  const summaries = tasks
    .filter((t) => t.is_summary)
    .sort((a, b) => b.outline_level - a.outline_level);

  // Use a mutable map to propagate computed summary dates upward
  const computedDates = new Map<
    string,
    { start: Date; finish: Date; duration: number; pct: number; critical: boolean }
  >();

  // Pre-populate with leaf task dates
  for (const task of tasks) {
    if (!task.is_summary && task.early_start && task.early_finish) {
      computedDates.set(task.task_uid, {
        start: new Date(task.early_start),
        finish: new Date(task.early_finish),
        duration: task.duration_minutes,
        pct: task.percent_complete,
        critical: task.is_critical,
      });
    }
  }

  for (const summary of summaries) {
    const children = childrenMap.get(summary.task_uid) ?? [];
    if (children.length === 0) continue;

    let minStart: Date | null = null;
    let maxFinish: Date | null = null;
    let totalWeightedPct = 0;
    let totalDuration = 0;
    let anyCritical = false;

    for (const child of children) {
      const childData = computedDates.get(child.task_uid);
      if (!childData) continue;

      if (!minStart || childData.start < minStart) {
        minStart = childData.start;
      }
      if (!maxFinish || childData.finish > maxFinish) {
        maxFinish = childData.finish;
      }

      // Weighted % complete: weight by duration (milestones contribute 0 weight)
      const weight = childData.duration || 0;
      totalWeightedPct += childData.pct * weight;
      totalDuration += weight;

      if (childData.critical) anyCritical = true;
    }

    if (!minStart || !maxFinish) continue;

    const derivedDuration = getWorkingMinutesBetween(minStart, maxFinish, calendar);
    const weightedPct = totalDuration > 0
      ? Math.round((totalWeightedPct / totalDuration) * 100) / 100
      : 0;

    const result: RollupResult = {
      task_uid: summary.task_uid,
      start_at: minStart,
      finish_at: maxFinish,
      duration_minutes: derivedDuration,
      percent_complete: weightedPct,
      is_critical: anyCritical,
    };

    results.push(result);

    // Store so parent summaries can use this
    computedDates.set(summary.task_uid, {
      start: minStart,
      finish: maxFinish,
      duration: derivedDuration,
      pct: weightedPct,
      critical: anyCritical,
    });
  }

  return results;
}

/**
 * Detect which tasks should be marked as summary.
 * A task is a summary if it has at least one child.
 *
 * Returns task_uids that should be is_summary=true.
 */
export function detectSummaryTasks(tasks: Task[]): Set<string> {
  const parentIds = new Set<string>();
  for (const task of tasks) {
    if (task.parent_id && !task.archived_at) {
      parentIds.add(task.parent_id);
    }
  }
  return parentIds;
}

/**
 * Find all ancestor task_uids for a given task (for incremental rollup).
 */
export function getAncestorChain(
  taskUid: string,
  taskMap: Map<string, Task>
): string[] {
  const ancestors: string[] = [];
  let current = taskMap.get(taskUid);
  while (current?.parent_id) {
    ancestors.push(current.parent_id);
    current = taskMap.get(current.parent_id);
  }
  return ancestors;
}