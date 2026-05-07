// ═══════════════════════════════════════════════════════════════
// CONTROLLER — schedules
// Handles schedule CRUD and manual full-recalc trigger.
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import {
  apiSuccess,
  apiCreated,
  apiError,
  apiNotFound,
  apiValidationError,
  getRequestContext,
} from "@/lib/api-response";
import { createScheduleSchema, updateScheduleSchema } from "@/lib/validation/schemas";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { dependenciesRepository } from "@/services/repositories/dependencies.repository";
import { recalculateSchedule } from "@/services/recalc.service";
import { ZodError } from "zod";

export const schedulesController = {
  /**
   * GET /api/v1/projects/:projectId/schedules
   */
  async list(req: NextRequest, projectId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedules = await schedulesRepository.findByProject(ctx.tenantId, projectId);
      return apiSuccess({ schedules }, `Loaded ${schedules.length} schedules`);
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * POST /api/v1/projects/:projectId/schedules
   * Creates a schedule. Auto-creates a default Standard calendar if none exists.
   */
  async create(req: NextRequest, projectId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = createScheduleSchema.parse(body);

      // Ensure project has a default calendar
      let defaultCal = await calendarsRepository.findDefault(ctx.tenantId, projectId);
      if (!defaultCal) {
        defaultCal = await calendarsRepository.createDefaultStandard(ctx.tenantId, projectId);
      }

      const schedule = await schedulesRepository.create(ctx.tenantId, projectId, {
        ...data,
        default_calendar_id: data.default_calendar_id ?? defaultCal.id,
      });

      return apiCreated({ schedule }, "Schedule created");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * GET /api/v1/projects/:projectId/schedules/:scheduleId
   */
  async getOne(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!schedule) return apiNotFound("Schedule");
      return apiSuccess({ schedule });
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * GET /api/v1/projects/:projectId/schedules/:scheduleId/bootstrap
   * Loads the workspace in one round-trip so the client can prime
   * schedule, task, dependency, and calendar caches at once.
   */
  async bootstrap(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const [tasks, dependencies, calendars] = await Promise.all([
        tasksRepository.findBySchedule(scheduleId),
        dependenciesRepository.findBySchedule(scheduleId),
        calendarsRepository.findByProject(ctx.tenantId, projectId),
      ]);

      return apiSuccess(
        { schedule, tasks, dependencies, calendars },
        "Workspace bootstrap loaded"
      );
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * PATCH /api/v1/projects/:projectId/schedules/:scheduleId
   * Updates name, project_start_date, view_state, etc.
   * If project_start_date changes, triggers full recalc.
   */
  async update(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = updateScheduleSchema.parse(body);

      const existing = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!existing) return apiNotFound("Schedule");

      const updated = await schedulesRepository.update(scheduleId, data);
      if (!updated) return apiError("Update failed", 500, "INTERNAL_ERROR");

      // If fields that affect scheduling logic changed, recalculate everything.
      const startDateChanged =
        data.project_start_date !== undefined &&
        data.project_start_date !== existing.project_start_date;
      const defaultCalendarChanged =
        data.default_calendar_id !== undefined &&
        data.default_calendar_id !== existing.default_calendar_id;
      const criticalThresholdChanged =
        data.critical_threshold !== undefined &&
        data.critical_threshold !== existing.critical_threshold;

      if (startDateChanged || defaultCalendarChanged || criticalThresholdChanged) {
        const recalcResult = await recalculateSchedule(scheduleId);
        return apiSuccess(
          {
            schedule: updated,
            patches: recalcResult.patches,
            affected_task_uids: recalcResult.affectedTaskUids,
            warnings: recalcResult.warnings,
          },
          "Schedule updated and recalculated"
        );
      }

      return apiSuccess({ schedule: updated, patches: [], affected_task_uids: [] }, "Schedule updated");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * DELETE /api/v1/projects/:projectId/schedules/:scheduleId
   * Archives the schedule.
   */
  async remove(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const existing = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!existing) return apiNotFound("Schedule");

      const archived = await schedulesRepository.archive(scheduleId);
      if (!archived) return apiError("Delete failed", 500, "INTERNAL_ERROR");
      return apiSuccess({ schedule_id: scheduleId }, "Schedule deleted");
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * DELETE /api/v1/projects/:projectId/schedules?all=true
   * Archives every schedule in the project.
   */
  async removeAll(req: NextRequest, projectId: string) {
    try {
      const all = req.nextUrl.searchParams.get("all");
      if (all !== "true" && all !== "1") {
        return apiError("Specify ?all=true to delete all schedules", 400, "BULK_DELETE_FLAG_REQUIRED");
      }

      const ctx = getRequestContext(req);
      const result = await schedulesRepository.archiveByProject(ctx.tenantId, projectId);

      return apiSuccess(
        result,
        result.deleted_count > 0
          ? `Deleted ${result.deleted_count} schedules`
          : "No active schedules to delete"
      );
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * POST /api/v1/projects/:projectId/schedules/:scheduleId/recalculate
   * Manual full-schedule recalculation.
   */
  async recalculate(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const existing = await schedulesRepository.findByProjectAndId(ctx.tenantId, projectId, scheduleId);
      if (!existing) return apiNotFound("Schedule");

      const result = await recalculateSchedule(scheduleId);
      return apiSuccess(
        {
          patches: result.patches,
          affected_task_uids: result.affectedTaskUids,
          warnings: result.warnings,
        },
        `Recalculated ${result.affectedTaskUids.length} tasks`
      );
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },
};
