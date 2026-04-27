// ═══════════════════════════════════════════════════════════════
// WORKER CLIENT — Promise-based wrapper for scheduling worker
//
// Usage:
//   const client = getSchedulingWorker();
//   const result = await client.recalcAll({ tasks, deps, ... });
//
// Features:
//   - Promise-based API (no manual postMessage/onmessage)
//   - Auto-incrementing message IDs
//   - Timeout handling (default 30s)
//   - Singleton pattern (one worker per tab)
//   - Graceful fallback to main-thread if Worker unavailable
// ═══════════════════════════════════════════════════════════════

import type { Task, Dependency } from "@/types";
import type { CalendarData } from "@/lib/scheduling/calendar-resolver";
import type { EngineResult } from "@/lib/scheduling/scheduling-engine";
import type {
  WorkerRequest,
  WorkerResponse,
} from "@/workers/scheduling-engine.worker";

const WORKER_TIMEOUT_MS = 30_000;

// ── Types ─────────────────────────────────────────────────────

export interface SchedulingWorkerClient {
  /** Full recalculation */
  recalcAll(input: WorkerInput): Promise<EngineResult>;
  /** Incremental recalc from a changed task */
  recalcFrom(changedTaskUid: string, input: WorkerInput): Promise<EngineResult>;
  /** Terminate the worker */
  terminate(): void;
}

export interface WorkerInput {
  tasks: Task[];
  dependencies: Dependency[];
  calendar: CalendarData;
  projectStart: string; // ISO date string
}

// ── Pending request tracking ──────────────────────────────────

interface PendingRequest {
  resolve: (result: EngineResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

// ── Singleton ─────────────────────────────────────────────────

let instance: SchedulingWorkerClient | null = null;

/**
 * Get (or create) the singleton scheduling worker client.
 *
 * In SSR / non-browser environments, returns a fallback that runs
 * the engine on the main thread.
 */
export function getSchedulingWorker(): SchedulingWorkerClient {
  if (instance) return instance;

  // Check if we can use Worker
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    instance = createMainThreadFallback();
    return instance;
  }

  try {
    instance = createWorkerClient();
  } catch {
    // If Worker construction fails, fallback to main thread
    console.warn(
      "[SchedulingWorker] Web Worker unavailable, using main-thread fallback"
    );
    instance = createMainThreadFallback();
  }

  return instance;
}

// ── Worker client implementation ──────────────────────────────

function createWorkerClient(): SchedulingWorkerClient {
  const worker = new Worker(
    new URL("@/workers/scheduling-engine.worker.ts", import.meta.url),
    { type: "module" }
  );

  let nextId = 1;
  const pending = new Map<string, PendingRequest>();

  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const { id, type, payload } = event.data;
    const req = pending.get(id);
    if (!req) return;

    clearTimeout(req.timer);
    pending.delete(id);

    if (type === "error") {
      req.reject(
        new Error((payload as { message: string }).message)
      );
    } else {
      req.resolve(payload as EngineResult);
    }
  };

  worker.onerror = (err) => {
    console.error("[SchedulingWorker] Worker error:", err);
    // Reject all pending requests
    for (const [id, req] of pending) {
      clearTimeout(req.timer);
      req.reject(new Error("Worker crashed"));
      pending.delete(id);
    }
    // Reset singleton so next call creates a fresh worker
    instance = null;
  };

  function send(
    type: WorkerRequest["type"],
    input: WorkerInput,
    changedTaskUid?: string
  ): Promise<EngineResult> {
    return new Promise<EngineResult>((resolve, reject) => {
      const id = String(nextId++);

      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Worker request ${id} timed out after ${WORKER_TIMEOUT_MS}ms`));
      }, WORKER_TIMEOUT_MS);

      pending.set(id, { resolve, reject, timer });

      const msg: WorkerRequest = {
        id,
        type,
        payload: {
          tasks: input.tasks,
          dependencies: input.dependencies,
          calendar: input.calendar,
          projectStart: input.projectStart,
          changedTaskUid,
        },
      };

      worker.postMessage(msg);
    });
  }

  return {
    recalcAll: (input) => send("recalcAll", input),
    recalcFrom: (uid, input) => send("recalcFrom", input, uid),
    terminate: () => {
      for (const [, req] of pending) {
        clearTimeout(req.timer);
        req.reject(new Error("Worker terminated"));
      }
      pending.clear();
      worker.terminate();
      instance = null;
    },
  };
}

// ── Main-thread fallback ──────────────────────────────────────

function createMainThreadFallback(): SchedulingWorkerClient {
  // Lazy import to avoid circular deps at module level
  let engineModule: typeof import("@/lib/scheduling/scheduling-engine") | null =
    null;

  async function getEngine() {
    if (!engineModule) {
      engineModule = await import("@/lib/scheduling/scheduling-engine");
    }
    return engineModule;
  }

  return {
    async recalcAll(input) {
      const engine = await getEngine();
      return engine.recalculateAll({
        tasks: input.tasks,
        dependencies: input.dependencies,
        calendar: input.calendar,
        projectStart: new Date(input.projectStart),
      });
    },
    async recalcFrom(changedTaskUid, input) {
      const engine = await getEngine();
      return engine.recalculateFromTask(changedTaskUid, {
        tasks: input.tasks,
        dependencies: input.dependencies,
        calendar: input.calendar,
        projectStart: new Date(input.projectStart),
      });
    },
    terminate() {
      instance = null;
    },
  };
}
