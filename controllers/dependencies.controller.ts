// ═══════════════════════════════════════════════════════════════
// CONTROLLER — dependencies
// Handles dependency CRUD with cycle detection and parser validation.
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import {
  apiSuccess,
  apiCreated,
  apiError,
  apiNotFound,
  apiValidationError,
  apiUnprocessable,
  getRequestContext,
} from "@/lib/api-response";
import { createDependencySchema, updateDependencySchema } from "@/lib/validation/schemas";
import { dependenciesRepository } from "@/services/repositories/dependencies.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { recalculateFromTask } from "@/services/recalc.service";
import { checkForCycles } from "@/lib/scheduling";
import { ZodError } from "zod";

export const dependenciesController = {
  /**
   * GET /api/v1/projects/:projectId/schedules/:scheduleId/dependencies
   */
  async list(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!schedule) return apiNotFound("Schedule");

      const deps = await dependenciesRepository.findBySchedule(scheduleId);
      return apiSuccess({ dependencies: deps }, `Loaded ${deps.length} dependencies`);
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * POST /api/v1/projects/:projectId/schedules/:scheduleId/dependencies
   * Creates a dependency. Rejects if it would create a cycle.
   */
  async create(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = createDependencySchema.parse(body);

      const schedule = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!schedule) return apiNotFound("Schedule");

      // Verify both tasks exist and belong to this schedule
      const [pred, succ] = await Promise.all([
        tasksRepository.findByUid(data.predecessor_task_uid),
        tasksRepository.findByUid(data.successor_task_uid),
      ]);

      if (!pred || pred.schedule_id !== scheduleId) {
        return apiNotFound("Predecessor task");
      }
      if (!succ || succ.schedule_id !== scheduleId) {
        return apiNotFound("Successor task");
      }
      if (pred.task_uid === succ.task_uid) {
        return apiUnprocessable(
          "A task cannot depend on itself",
          "INVALID_DEPENDENCY"
        );
      }

      // Cycle check
      const existing = await dependenciesRepository.findBySchedule(scheduleId);
      const cycleCheck = checkForCycles(existing, {
        predecessor_task_uid: data.predecessor_task_uid,
        successor_task_uid: data.successor_task_uid,
      });

      if (cycleCheck.has_cycle) {
        return apiUnprocessable(
          cycleCheck.message ?? "Circular dependency detected",
          "CIRCULAR_DEPENDENCY"
        );
      }

      const dep = await dependenciesRepository.create(
        scheduleId,
        ctx.tenantId,
        schedule.project_id,
        data
      );

      // Recalc from successor (downstream propagation)
      const recalcResult = await recalculateFromTask(data.successor_task_uid);
      const dependencies = await dependenciesRepository.findBySchedule(scheduleId);

      return apiCreated(
        {
          dependency: dep,
          dependencies,
          patches: recalcResult.patches,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: recalcResult.warnings,
        },
        "Dependency created"
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * PATCH /api/v1/projects/:projectId/schedules/:scheduleId/dependencies/:depId
   */
  async update(req: NextRequest, projectId: string, scheduleId: string, depId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = updateDependencySchema.parse(body);

      const schedule = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!schedule) return apiNotFound("Schedule");

      const existing = await dependenciesRepository.findById(depId);
      if (!existing) return apiNotFound("Dependency");
      if (existing.schedule_id !== scheduleId) {
        return apiError("Dependency does not belong to this schedule", 403, "FORBIDDEN");
      }

      const updated = await dependenciesRepository.update(depId, data);
      if (!updated) return apiError("Update failed", 500, "INTERNAL_ERROR");

      const recalcResult = await recalculateFromTask(existing.successor_task_uid);
      const dependencies = await dependenciesRepository.findBySchedule(scheduleId);

      return apiSuccess(
        {
          dependency: updated,
          dependencies,
          patches: recalcResult.patches,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: recalcResult.warnings,
        },
        "Dependency updated"
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * DELETE /api/v1/projects/:projectId/schedules/:scheduleId/dependencies/:depId
   */
  async remove(req: NextRequest, projectId: string, scheduleId: string, depId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!schedule) return apiNotFound("Schedule");

      const existing = await dependenciesRepository.findById(depId);
      if (!existing) return apiNotFound("Dependency");
      if (existing.schedule_id !== scheduleId) {
        return apiError("Dependency does not belong to this schedule", 403, "FORBIDDEN");
      }

      const deleted = await dependenciesRepository.delete(depId);
      if (!deleted) return apiError("Delete failed", 500, "INTERNAL_ERROR");

      const recalcResult = await recalculateFromTask(existing.successor_task_uid);
      const dependencies = await dependenciesRepository.findBySchedule(scheduleId);

      return apiSuccess(
        {
          dependency_id: depId,
          dependencies,
          patches: recalcResult.patches,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: recalcResult.warnings,
        },
        "Dependency deleted"
      );
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },
};
