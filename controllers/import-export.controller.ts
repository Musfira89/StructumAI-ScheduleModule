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
import { importJobsRepository } from "@/services/repositories/import-jobs.repository";
import {
  commitImport,
  createImportPreview,
  exportSchedule,
} from "@/services/import-export/import-export.service";

const commitImportSchema = z.object({
  job_id: z.string().uuid(),
  mapping: z.record(z.string(), z.string()),
  hours_per_day: z.number().optional(),
});

const exportSchema = z.object({
  format: z.enum(["csv", "xlsx", "json"]),
  columns: z.array(z.string()).default([]),
  task_uids: z.array(z.string().uuid()).optional(),
  hours_per_day: z.number().optional(),
});

export const importExportController = {
  async import(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const contentType = req.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const body = commitImportSchema.parse(await req.json());
        const existingJob = await importJobsRepository.findById(
          ctx.tenantId,
          scheduleId,
          body.job_id
        );
        if (!existingJob) return apiNotFound("Import job");

        const queuedJob = await importJobsRepository.update(body.job_id, {
          status: "queued",
          progress: 30,
          mapping: body.mapping,
          errors: [],
        });

        void commitImport({
          scheduleId,
          tenantId: ctx.tenantId,
          projectId,
          jobId: body.job_id,
          mapping: body.mapping,
          hoursPerDay: body.hours_per_day,
        });
        return apiSuccess(queuedJob ?? existingJob, "Import queued");
      }

      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return apiError("Import file is required", 400, "FILE_REQUIRED");
      }

      const preview = await createImportPreview({
        scheduleId,
        tenantId: ctx.tenantId,
        projectId,
        file,
      });
      return apiCreated(preview, "Import preview ready");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "IMPORT_ERROR");
    }
  },

  async importStatus(
    req: NextRequest,
    projectId: string,
    scheduleId: string,
    jobId: string
  ) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const job = await importJobsRepository.findById(ctx.tenantId, scheduleId, jobId);
      if (!job) return apiNotFound("Import job");
      return apiSuccess(job, "Import status loaded");
    } catch (err) {
      return apiError((err as Error).message, 500, "IMPORT_STATUS_ERROR");
    }
  },

  async export(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const body = exportSchema.parse(await req.json());
      const result = await exportSchedule({
        scheduleId,
        tenantId: ctx.tenantId,
        projectId,
        format: body.format,
        columns: body.columns,
        taskUids: body.task_uids,
        hoursPerDay: body.hours_per_day,
      });
      return apiSuccess(result, "Export ready");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "EXPORT_ERROR");
    }
  },
};
