// ═══════════════════════════════════════════════════════════════
// CYCLE DETECTION — Topological sort with Kahn's algorithm
// Detects circular dependencies and returns the cycle chain.
//
// PURE function — no DB access. Runs in Web Worker or Node.js.
// ═══════════════════════════════════════════════════════════════

import type { Dependency } from "@/types";

interface CycleCheckResult {
  has_cycle: boolean;
  /** If cycle found, the task UIDs involved in the cycle */
  cycle_chain: string[];
  /** Human-readable message */
  message: string | null;
  /** Topological order if no cycle (useful for scheduling engine) */
  topological_order: string[] | null;
}

/**
 * Check if adding a new dependency would create a cycle.
 *
 * @param existing  All current dependencies in the schedule
 * @param new_dep   The dependency to check (predecessor → successor)
 * @returns         CycleCheckResult
 */
export function checkForCycles(
  existing: Pick<Dependency, "predecessor_task_uid" | "successor_task_uid">[],
  new_dep?: { predecessor_task_uid: string; successor_task_uid: string }
): CycleCheckResult {
  // Build adjacency list: predecessor → [successors]
  const graph = new Map<string, Set<string>>();
  const allNodes = new Set<string>();
  const inDegree = new Map<string, number>();

  const deps = new_dep ? [...existing, new_dep] : existing;

  for (const dep of deps) {
    allNodes.add(dep.predecessor_task_uid);
    allNodes.add(dep.successor_task_uid);

    if (!graph.has(dep.predecessor_task_uid)) {
      graph.set(dep.predecessor_task_uid, new Set());
    }
    graph.get(dep.predecessor_task_uid)!.add(dep.successor_task_uid);
  }

  // Initialize in-degree counts
  for (const node of allNodes) {
    inDegree.set(node, 0);
  }
  for (const [, successors] of graph) {
    for (const succ of successors) {
      inDegree.set(succ, (inDegree.get(succ) ?? 0) + 1);
    }
  }

  // Kahn's algorithm
  const queue: string[] = [];
  for (const [node, deg] of inDegree) {
    if (deg === 0) queue.push(node);
  }

  const sorted: string[] = [];

  while (queue.length > 0) {
    const node = queue.shift()!;
    sorted.push(node);

    const successors = graph.get(node);
    if (successors) {
      for (const succ of successors) {
        const newDeg = (inDegree.get(succ) ?? 0) - 1;
        inDegree.set(succ, newDeg);
        if (newDeg === 0) queue.push(succ);
      }
    }
  }

  if (sorted.length === allNodes.size) {
    // No cycle
    return {
      has_cycle: false,
      cycle_chain: [],
      message: null,
      topological_order: sorted,
    };
  }

  // Cycle detected — find the nodes involved
  const cycleNodes = [...allNodes].filter((n) => !sorted.includes(n));

  // Trace the actual cycle chain for a human-readable message
  const chain = traceCycle(graph, cycleNodes);

  return {
    has_cycle: true,
    cycle_chain: chain,
    message: `Circular dependency detected: ${chain.join(" → ")}`,
    topological_order: null,
  };
}

/**
 * Trace a cycle starting from one of the cycle nodes using DFS.
 */
function traceCycle(
  graph: Map<string, Set<string>>,
  cycleNodes: string[]
): string[] {
  if (cycleNodes.length === 0) return [];

  const start = cycleNodes[0];
  const visited = new Set<string>();
  const path: string[] = [];

  function dfs(node: string): boolean {
    if (visited.has(node)) {
      // Found the start of the cycle
      const cycleStart = path.indexOf(node);
      if (cycleStart >= 0) {
        path.push(node); // close the loop
        path.splice(0, cycleStart); // trim prefix before cycle
        return true;
      }
      return false;
    }

    visited.add(node);
    path.push(node);

    const successors = graph.get(node);
    if (successors) {
      for (const succ of successors) {
        if (cycleNodes.includes(succ) && dfs(succ)) {
          return true;
        }
      }
    }

    path.pop();
    return false;
  }

  dfs(start);
  return path;
}

/**
 * Build topological order for the scheduling engine.
 * Returns null if a cycle exists.
 */
export function topologicalSort(
  deps: Pick<Dependency, "predecessor_task_uid" | "successor_task_uid">[],
  allTaskUids: string[]
): string[] | null {
  const result = checkForCycles(deps);
  if (result.has_cycle) return null;

  // The topological_order from checkForCycles only includes nodes in the
  // dependency graph. Prepend any tasks with no dependencies.
  const inGraph = new Set(result.topological_order ?? []);
  const orphans = allTaskUids.filter((uid) => !inGraph.has(uid));
  return [...orphans, ...(result.topological_order ?? [])];
}