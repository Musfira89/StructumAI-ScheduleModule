// ═══════════════════════════════════════════════════════════════
// CONTROLLER — predecessor edits
// Dedicated endpoint because the grid's predecessor cell sends
// a string (e.g., "5FS+2d,7SS") that needs parsing, diffing, and
// cycle-checking. Separating keeps /tasks/:uid PATCH clean.
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { z, ZodError } from "zod";
import {
  apiSuccess,
  apiError,
  apiFromError,
  apiNotFound,
  apiValidationError,
  apiUnprocessable,
  getRequestContext,
} from "@/lib/api-response";
import { SchedulingError } from "@/lib/scheduling-error";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { dependenciesRepository } from "@/services/repositories/dependencies.repository";
import { syncPredecessorString } from "@/services/predecessor-sync.service";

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

      // Return the complete current dependency list for this schedule so the
      // client can replace its cache in one shot — no merging logic needed
      // on the front end, and lag values (like -4d) are guaranteed to be fresh.
      const dependencies = await dependenciesRepository.findBySchedule(scheduleId);

      return apiSuccess(
        {
          created: result.created,
          updated: result.updated,
          deleted: result.deleted,
          patches: result.patches,
          affected_task_uids: result.affected_task_uids,
          dependencies,
        },
        `Predecessors synced (${result.created.length} created, ${result.updated.length} updated, ${result.deleted.length} deleted)`
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);

      // SchedulingError carries a machine-readable code — no fragile
      // substring matching on .message needed.
      if (err instanceof SchedulingError) {
        const domainCodes = new Set([
          "INVALID_PREDECESSOR",
          "TASK_NOT_FOUND",
          "SELF_DEPENDENCY",
          "CIRCULAR_DEPENDENCY",
          "UNPROCESSABLE",
        ] as const);
        if (domainCodes.has(err.code as never)) {
          return apiUnprocessable(err.message, err.code);
        }
      }

      return apiFromError(err, 500, "INTERNAL_ERROR");
    }
  },
};
