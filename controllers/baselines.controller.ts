import type { NextRequest } from "next/server";
import { z, ZodError } from "zod";
import {
  apiCreated,
  apiError,
  apiNotFound,
  apiSuccess,
  apiValidationError,
  getRequestContext,
} from "@/lib/api-response";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { getPrimaryBaseline, savePrimaryBaseline } from "@/services/baseline.service";

const saveBaselineSchema = z.object({
  name: z.string().min(1).max(120).optional(),
});

export const baselinesController = {
  async get(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const baseline = await getPrimaryBaseline(scheduleId);
      return apiSuccess({ baseline: baseline ?? null }, baseline ? "Baseline loaded" : "No baseline saved");
    } catch (err) {
      return apiError((err as Error).message, 500, "BASELINE_ERROR");
    }
  },

  async save(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const body = saveBaselineSchema.parse(await req.json().catch(() => ({})));
      const baseline = await savePrimaryBaseline({
        scheduleId,
        tenantId: ctx.tenantId,
        projectId,
        name: body.name,
      });
      return apiCreated({ baseline }, "Baseline saved");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "BASELINE_SAVE_ERROR");
    }
  },
};
