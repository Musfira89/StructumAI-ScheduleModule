import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  apiCreated,
  apiError,
  apiNotFound,
  apiSuccess,
  apiValidationError,
  getRequestContext,
} from "@/lib/api-response";
import { createViewSchema, updateViewSchema } from "@/lib/validation/schemas";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { viewsRepository } from "@/services/repositories/views.repository";
import type { SavedViewCreate, SavedViewUpdate } from "@/types";

export const viewsController = {
  async list(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const views = await viewsRepository.findBySchedule(ctx.tenantId, scheduleId);
      return apiSuccess({ views }, `Loaded ${views.length} views`);
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async create(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const body = await req.json();
      const data = createViewSchema.parse(body) as SavedViewCreate;
      const view = await viewsRepository.create(ctx.tenantId, scheduleId, data);
      return apiCreated({ view }, "View saved");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async update(
    req: NextRequest,
    projectId: string,
    scheduleId: string,
    viewId: string
  ) {
    try {
      const ctx = getRequestContext(req);
      const existing = await viewsRepository.findById(ctx.tenantId, scheduleId, viewId);
      if (!existing) return apiNotFound("View");

      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const body = await req.json();
      const data = updateViewSchema.parse(body) as SavedViewUpdate;
      const view = await viewsRepository.update(viewId, data);
      if (!view) return apiError("Update failed", 500, "INTERNAL_ERROR");
      return apiSuccess({ view }, "View updated");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async remove(
    req: NextRequest,
    projectId: string,
    scheduleId: string,
    viewId: string
  ) {
    try {
      const ctx = getRequestContext(req);
      const existing = await viewsRepository.findById(ctx.tenantId, scheduleId, viewId);
      if (!existing) return apiNotFound("View");

      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const deleted = await viewsRepository.remove(viewId);
      if (!deleted) return apiError("Delete failed", 500, "INTERNAL_ERROR");
      return apiSuccess({ view_id: viewId }, "View deleted");
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },
};
