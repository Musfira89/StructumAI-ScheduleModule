// ═══════════════════════════════════════════════════════════════
// WEB WORKER — Scheduling Engine (runs off-main-thread)
//
// Accepts messages from the main thread, runs the scheduling
// engine (forward pass + summary rollup + constraint enforcement),
// and posts results back.
//
// Message protocol:
//   Request:  { id, type: "recalcAll" | "recalcFrom", payload }
//   Response: { id, type: "result" | "error", payload }
// ═══════════════════════════════════════════════════════════════

import {
  recalculateAll,
  recalculateFromTask,
  type EngineInput,
  type EngineResult,
} from "@/lib/scheduling/scheduling-engine";

// ── Message types ─────────────────────────────────────────────

export interface WorkerRequest {
  id: string;
  type: "recalcAll" | "recalcFrom";
  payload: {
    tasks: EngineInput["tasks"];
    dependencies: EngineInput["dependencies"];
    calendar: EngineInput["calendar"];
    projectStart: string; // ISO string — we deserialize here
    changedTaskUid?: string; // only for "recalcFrom"
  };
}

export interface WorkerResponse {
  id: string;
  type: "result" | "error";
  payload: EngineResult | { message: string };
}

// ── Worker message handler ────────────────────────────────────

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { id, type, payload } = event.data;

  try {
    const input: EngineInput = {
      tasks: payload.tasks,
      dependencies: payload.dependencies,
      calendar: payload.calendar,
      projectStart: new Date(payload.projectStart),
    };

    let result: EngineResult;

    switch (type) {
      case "recalcAll":
        result = recalculateAll(input);
        break;

      case "recalcFrom":
        if (!payload.changedTaskUid) {
          throw new Error("recalcFrom requires changedTaskUid");
        }
        result = recalculateFromTask(payload.changedTaskUid, input);
        break;

      default:
        throw new Error(`Unknown message type: ${type}`);
    }

    // Serialize Date objects in patches (postMessage can't clone Dates reliably)
    const serializedResult: EngineResult = {
      ...result,
      updatedTasks: result.updatedTasks.map((p) => ({
        ...p,
        early_start: p.early_start ? (p.early_start.toISOString() as unknown as Date) : null,
        early_finish: p.early_finish ? (p.early_finish.toISOString() as unknown as Date) : null,
        late_start: p.late_start ? (p.late_start.toISOString() as unknown as Date) : null,
        late_finish: p.late_finish ? (p.late_finish.toISOString() as unknown as Date) : null,
        start_at: p.start_at ? (p.start_at.toISOString() as unknown as Date) : null,
        finish_at: p.finish_at ? (p.finish_at.toISOString() as unknown as Date) : null,
      })),
    };

    const response: WorkerResponse = {
      id,
      type: "result",
      payload: serializedResult,
    };

    (self as unknown as Worker).postMessage(response);
  } catch (err) {
    const response: WorkerResponse = {
      id,
      type: "error",
      payload: {
        message: err instanceof Error ? err.message : String(err),
      },
    };
    (self as unknown as Worker).postMessage(response);
  }
};
