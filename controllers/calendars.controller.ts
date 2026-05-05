import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  apiCreated,
  apiError,
  apiNotFound,
  apiValidationError,
  apiSuccess,
  getRequestContext,
} from "@/lib/api-response";
import { createCalendarSchema, updateCalendarSchema } from "@/lib/validation/schemas";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { recalculateSchedule } from "@/services/recalc.service";
import type { CalendarCreate, CalendarUpdate } from "@/types";

export const calendarsController = {
  async list(req: NextRequest, projectId: string) {
    try {
      const ctx = getRequestContext(req);
      const calendars = await calendarsRepository.findByProject(ctx.tenantId, projectId);
      return apiSuccess({ calendars }, `Loaded ${calendars.length} calendars`);
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async getOne(req: NextRequest, projectId: string, calendarId: string) {
    try {
      const ctx = getRequestContext(req);
      const calendar = await calendarsRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        calendarId
      );
      if (!calendar) return apiNotFound("Calendar");
      return apiSuccess({ calendar });
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async create(req: NextRequest, projectId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = createCalendarSchema.parse(body) as CalendarCreate;
      const calendar = await calendarsRepository.create(ctx.tenantId, projectId, data);
      return apiCreated({ calendar }, "Calendar created");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async update(req: NextRequest, projectId: string, calendarId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = updateCalendarSchema.parse(body) as CalendarUpdate;

      const existing = await calendarsRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        calendarId
      );
      if (!existing) return apiNotFound("Calendar");

      const calendar = await calendarsRepository.update(calendarId, data);
      if (!calendar) return apiError("Update failed", 500, "INTERNAL_ERROR");

      const schedules = await schedulesRepository.findByProject(ctx.tenantId, projectId);
      const scheduleRefs = await Promise.all(
        schedules.map(async (schedule) => {
          if (schedule.default_calendar_id === calendarId) return schedule.id;
          const tasks = await tasksRepository.findBySchedule(schedule.id);
          return tasks.some((task) => task.calendar_id === calendarId && !task.archived_at)
            ? schedule.id
            : null;
        })
      );

      await Promise.all(
        scheduleRefs
          .filter((scheduleId): scheduleId is string => Boolean(scheduleId))
          .map((scheduleId) => recalculateSchedule(scheduleId))
      );

      return apiSuccess({ calendar }, "Calendar updated");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async remove(req: NextRequest, projectId: string, calendarId: string) {
    try {
      const ctx = getRequestContext(req);
      const existing = await calendarsRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        calendarId
      );
      if (!existing) return apiNotFound("Calendar");
      if (existing.is_default) {
        return apiError("Default calendar cannot be deleted", 422, "DEFAULT_CALENDAR");
      }

      const deleted = await calendarsRepository.archive(calendarId);
      if (!deleted) return apiError("Delete failed", 500, "INTERNAL_ERROR");
      return apiSuccess({ calendar_id: calendarId }, "Calendar deleted");
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },
};
