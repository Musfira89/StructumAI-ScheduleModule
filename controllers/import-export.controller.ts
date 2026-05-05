import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import {
  apiCreated,
  apiError,
  apiNotFound,
  apiSuccess,
  apiValidationError,
  getRequestContext,
} from "@/lib/api-response";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { dependenciesRepository } from "@/services/repositories/dependencies.repository";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { importJobsRepository } from "@/services/repositories/import-jobs.repository";
import {
  commitImport,
  createImportPreview,
  exportSchedule,
} from "@/services/import-export/import-export.service";
import { renderSchedulePdf } from "@/services/import-export/pdf-export";

const commitImportSchema = z.object({
  job_id: z.string().uuid(),
  mapping: z.record(z.string(), z.string()),
  hours_per_day: z.number().optional(),
});

const exportSchema = z.object({
  format: z.enum(["csv", "xlsx", "json", "pdf"]),
  columns: z.array(z.string()).default([]),
  task_uids: z.array(z.string().uuid()).optional(),
  hours_per_day: z.number().optional(),
  timescale: z.enum(["day", "week", "month", "quarter"]).optional(),
  /** Mirrors the on-screen Critical Path toggle. PDF only paints bars
   * red when this is true. */
  show_critical_path: z.boolean().optional().default(false),
  /** When true, generates a white-background PDF matching the user's
   * active light mode. The client reads its localStorage theme and
   * sends this flag so the server-side renderer can match the screen. */
  light_mode: z.boolean().optional().default(false),
  /** Full-schedule reports can add detailed continuation pages after the
   * overview. Subset exports stay compact unless explicitly enabled. */
  detail_pages: z.boolean().optional().default(false),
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

      // PDF goes straight back to the browser as binary so the file
      // ends up on the user's local disk through the standard download
      // path — no S3 hop, no presigned URL, no expiring link. Other
      // formats keep the existing upload-and-return-URL flow because
      // they're often re-shared or revisited.
      if (body.format === "pdf") {
        const [tasks, dependencies, calendar, calendars] = await Promise.all([
          tasksRepository.findBySchedule(scheduleId),
          dependenciesRepository.findBySchedule(scheduleId),
          schedule.default_calendar_id
            ? calendarsRepository.findById(schedule.default_calendar_id)
            : calendarsRepository.findDefault(ctx.tenantId, projectId),
          calendarsRepository.findByProject(ctx.tenantId, projectId),
        ]);
        const hoursPerDay = body.hours_per_day ?? calendar?.hours_per_day ?? 8;

        const pdfBuffer = await renderSchedulePdf({
          schedule,
          tasks,
          dependencies,
          calendar: calendar ?? null,
          calendars,
          hoursPerDay,
          selectedTaskUids: body.task_uids ?? null,
          showCriticalPath: body.show_critical_path,
          lightMode: body.light_mode,
          detailPages: body.detail_pages,
          timescale: body.timescale ?? null,
        });

        const filename = sanitizeFilename(schedule.name) + ".pdf";
        return new NextResponse(new Uint8Array(pdfBuffer), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Content-Length": String(pdfBuffer.byteLength),
            "Cache-Control": "no-store",
          },
        });
      }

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

function sanitizeFilename(input: string): string {
  // Strip filesystem-unfriendly characters and produce a safe, portable
  // Content-Disposition filename that works on Windows, macOS, and Linux.
  //
  // Steps:
  //  1. Strip ASCII control characters
  //  2. Strip Windows-reserved and path-separator characters
  //  3. Replace whitespace runs with hyphens (spaces in filenames need
  //     quoting in Content-Disposition; hyphens are universally safe)
  //  4. Strip any remaining non-word / non-hyphen / non-dot characters
  //  5. Collapse consecutive hyphens and trim leading/trailing - or .
  return (
    input
      .replace(/[\x00-\x1F\x7F]/g, "")
      .replace(/[<>:"/\\|?*]/g, "")
      .replace(/\s+/g, "-")
      .replace(/[^\w\-.]/g, "")
      .replace(/-{2,}/g, "-")
      .replace(/^[-.]|[-.]$/g, "")
      .slice(0, 80) || "schedule-report"
  );
}
