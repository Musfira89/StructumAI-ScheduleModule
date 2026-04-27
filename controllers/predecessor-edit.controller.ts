// ═══════════════════════════════════════════════════════════════
// CONTROLLER — predecessor edits
// Dedicated endpoint because the grid's predecessor cell sends
// a string (e.g., "5FS+2d,7SS") that needs parsing, diffing, and
// cycle-checking. Separating keeps /tasks/:uid PATCH clean.
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  apiSuccess,
  apiError,
  apiNotFound,
  apiValidationError,
  apiUnprocessable,
  getRequestContext,
} from "@/lib/api-response";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { syncPredecessorString } from "@/services/predecessor-sync.service";
import { ZodError } from "zod";

const predecessorUpdateSchema = z.object({
  predecessors: z.string().max(500),
});

export const predecessorEditController = {
  /**
   * PATCH /api/v1/projects/:projectId/schedules/:scheduleId/tasks/:taskUid/predecessors
   * Body: { predecessors: "5FS+2d,7SS" }
   */
  async update(req: NextRequest, projectId: string, scheduleId: string, taskUid: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const { predecessors } = predecessorUpdateSchema.parse(body);

      const schedule = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!schedule) return apiNotFound("Schedule");

      const task = await tasksRepository.findByUid(taskUid);
      if (!task) return apiNotFound("Task");
      if (task.schedule_id !== scheduleId) {
        return apiError("Task does not belong to this schedule", 403, "FORBIDDEN");
      }

      const result = await syncPredecessorString(taskUid, predecessors);

      return apiSuccess(
        {
          created: result.created,
          updated: result.updated,
          deleted: result.deleted,
          patches: result.patches,
          affected_task_uids: result.affected_task_uids,
        },
        `Predecessors synced (${result.created.length} created, ${result.updated.length} updated, ${result.deleted.length} deleted)`
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      const msg = (err as Error).message;

      // Parser errors, cycle errors, etc. → 422
      if (
        msg.includes("Invalid predecessor") ||
        msg.includes("not found") ||
        msg.includes("Circular") ||
        msg.includes("cannot depend on itself")
      ) {
        const code = msg.includes("Circular")
          ? "CIRCULAR_DEPENDENCY"
          : msg.includes("Invalid predecessor")
          ? "INVALID_PREDECESSOR"
          : "UNPROCESSABLE";
        return apiUnprocessable(msg, code);
      }

      return apiError(msg, 500, "INTERNAL_ERROR");
    }
  },
};
