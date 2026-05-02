// ═══════════════════════════════════════════════════════════════
// SERVICE — predecessor-sync.service.ts
//
// Syncs a predecessor string (like "5FS+2d,7SS") to the dependencies
// table for a given successor task. Parses, diffs, creates/updates/deletes.
//
// Used by the grid's predecessor cell edit flow.
// ═══════════════════════════════════════════════════════════════

import { parsePredecessorString, checkForCycles } from "@/lib/scheduling";
import { SchedulingError } from "@/lib/scheduling-error";
import { tasksRepository } from "./repositories/tasks.repository";
import { dependenciesRepository } from "./repositories/dependencies.repository";
import { schedulesRepository } from "./repositories/schedules.repository";
import { recalculateFromTask } from "./recalc.service";
import type { Dependency } from "@/types";

export interface SyncPredecessorsResult {
  created: Dependency[];
  updated: Dependency[];
  deleted: string[];
  patches: Awaited<ReturnType<typeof recalculateFromTask>>["patches"];
  affected_task_uids: string[];
  parse_errors: string[];
}

/**
 * Sync a predecessor string for a successor task.
 *
 * @param successorTaskUid   The task whose predecessor cell was edited
 * @param predecessorString  The new string value (e.g., "5FS+2d,7SS")
 */
export async function syncPredecessorString(
  successorTaskUid: string,
  predecessorString: string
): Promise<SyncPredecessorsResult> {
  // 1. Load successor task
  const succ = await tasksRepository.findByUid(successorTaskUid);
  if (!succ) throw new SchedulingError(`Task ${successorTaskUid} not found`, "TASK_NOT_FOUND");

  const schedule = await schedulesRepository.findById(succ.schedule_id);
  if (!schedule) throw new SchedulingError(`Schedule not found`, "SCHEDULE_NOT_FOUND");

  // 2. Parse the string
  const trimmed = predecessorString.trim();
  const parsed = trimmed
    ? parsePredecessorString(trimmed)
    : { predecessors: [], errors: [] };

  if (parsed.errors.length > 0) {
    // Surface parser errors as a typed SchedulingError so the controller
    // can classify the response code without fragile string matching.
    throw new SchedulingError(
      `Invalid predecessor string: ${parsed.errors.join("; ")}`,
      "INVALID_PREDECESSOR"
    );
  }

  // 3. Resolve display_ids to task_uids
  const allTasks = await tasksRepository.findBySchedule(succ.schedule_id);
  const displayToUid = new Map<number, string>();
  for (const t of allTasks) {
    displayToUid.set(t.display_id, t.task_uid);
  }

  const resolvedPreds: {
    predecessor_task_uid: string;
    link_type: "FS" | "SS" | "FF" | "SF";
    lag_value: number;
    lag_unit: "m" | "h" | "d" | "w";
  }[] = [];

  for (const p of parsed.predecessors) {
    const predUid = displayToUid.get(p.display_id);
    if (!predUid) {
      throw new SchedulingError(`Predecessor task ID ${p.display_id} not found`, "TASK_NOT_FOUND");
    }
    if (predUid === successorTaskUid) {
      throw new SchedulingError(
        `A task cannot depend on itself (task ${p.display_id})`,
        "SELF_DEPENDENCY"
      );
    }
    resolvedPreds.push({
      predecessor_task_uid: predUid,
      link_type: p.link_type,
      lag_value: p.lag_value,
      lag_unit: p.lag_unit,
    });
  }

  // 4. Load existing dependencies for this successor
  const existingDeps = await dependenciesRepository.findPredecessors(successorTaskUid);

  // 5. Diff: for each in resolvedPreds, find match in existing
  const toCreate: typeof resolvedPreds = [];
  const toUpdate: { id: string; link_type: string; lag_value: number; lag_unit: string }[] = [];
  const keptIds = new Set<string>();

  for (const desired of resolvedPreds) {
    const match = existingDeps.find(
      (d) => d.predecessor_task_uid === desired.predecessor_task_uid
    );
    if (match) {
      keptIds.add(match.id);
      // Update if anything changed
      if (
        match.link_type !== desired.link_type ||
        Number(match.lag_value) !== desired.lag_value ||
        match.lag_unit !== desired.lag_unit
      ) {
        toUpdate.push({
          id: match.id,
          link_type: desired.link_type,
          lag_value: desired.lag_value,
          lag_unit: desired.lag_unit,
        });
      }
    } else {
      toCreate.push(desired);
    }
  }

  // 6. Deletions: existing deps not in keptIds
  const toDelete = existingDeps.filter((d) => !keptIds.has(d.id)).map((d) => d.id);

  // 7. Cycle check: simulate final state
  const allDepsInSchedule = await dependenciesRepository.findBySchedule(succ.schedule_id);
  const remaining = allDepsInSchedule.filter(
    (d) => !toDelete.includes(d.id) && d.successor_task_uid !== successorTaskUid
  );
  const simulatedFinal: Pick<Dependency, "predecessor_task_uid" | "successor_task_uid">[] = [
    ...remaining.map((d) => ({
      predecessor_task_uid: d.predecessor_task_uid,
      successor_task_uid: d.successor_task_uid,
    })),
    ...toCreate.map((p) => ({
      predecessor_task_uid: p.predecessor_task_uid,
      successor_task_uid: successorTaskUid,
    })),
    // Preserve updated ones (they keep same pred/succ)
    ...existingDeps
      .filter((d) => keptIds.has(d.id))
      .map((d) => ({
        predecessor_task_uid: d.predecessor_task_uid,
        successor_task_uid: d.successor_task_uid,
      })),
  ];

  const cycleCheck = checkForCycles(simulatedFinal);
  if (cycleCheck.has_cycle) {
    throw new SchedulingError(
      cycleCheck.message ?? "Circular dependency detected",
      "CIRCULAR_DEPENDENCY"
    );
  }

  // 8. Apply changes
  const created: Dependency[] = [];
  for (const c of toCreate) {
    const dep = await dependenciesRepository.create(
      succ.schedule_id,
      succ.tenant_id,
      succ.project_id,
      {
        predecessor_task_uid: c.predecessor_task_uid,
        successor_task_uid: successorTaskUid,
        link_type: c.link_type,
        lag_value: c.lag_value,
        lag_unit: c.lag_unit,
      }
    );
    created.push(dep);
  }

  const updated: Dependency[] = [];
  for (const u of toUpdate) {
    const dep = await dependenciesRepository.update(u.id, {
      link_type: u.link_type as "FS" | "SS" | "FF" | "SF",
      lag_value: u.lag_value,
      lag_unit: u.lag_unit as "m" | "h" | "d" | "w",
    });
    if (dep) updated.push(dep);
  }

  for (const depId of toDelete) {
    await dependenciesRepository.delete(depId);
  }

  // 9. Recalc from successor
  const recalcResult = await recalculateFromTask(successorTaskUid);

  return {
    created,
    updated,
    deleted: toDelete,
    patches: recalcResult.patches,
    affected_task_uids: recalcResult.affectedTaskUids,
    parse_errors: [],
  };
}