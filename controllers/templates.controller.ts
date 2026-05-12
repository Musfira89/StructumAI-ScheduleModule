// ═══════════════════════════════════════════════════════════════
// CONTROLLER — Schedule Templates
//
// Endpoints:
//   GET    /templates           → list all templates
//   POST   /templates           → save current schedule as template
//   GET    /templates/:id       → get single template
//   DELETE /templates/:id       → remove a user-created template
//   POST   /templates/:id/apply → create new schedule from template
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import {
  apiSuccess,
  apiCreated,
  apiError,
  apiFromError,
  apiNotFound,
  apiValidationError,
  getRequestContext,
} from "@/lib/api-response";
import { createTemplateSchema, applyTemplateSchema } from "@/lib/validation/schemas";
import { templatesRepository } from "@/services/repositories/templates.repository";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { recalculateSchedule } from "@/services/recalc.service";
import { ZodError } from "zod";

export const templatesController = {
  /**
   * GET /api/v1/projects/:projectId/templates
   * List all templates (tenant-owned + built-ins).
   */
  async list(req: NextRequest, projectId: string) {
    try {
      const ctx = getRequestContext(req);
      const templates = await templatesRepository.findAll(ctx.tenantId);
      return apiSuccess(
        { templates },
        `Loaded ${templates.length} templates`
      );
    } catch (err) {
      return apiFromError(err, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * POST /api/v1/projects/:projectId/templates
   * Save an existing schedule as a reusable template.
   */
  async create(req: NextRequest, projectId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = createTemplateSchema.parse(body);

      const template = await templatesRepository.createFromSchedule(
        ctx.tenantId,
        projectId,
        data.schedule_id,
        {
          name: data.name,
          description: data.description,
          category: data.category,
        }
      );

      return apiCreated({ template }, "Template saved");
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      if ((err as Error).message === "Schedule not found")
        return apiNotFound("Schedule");
      return apiFromError(err, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * GET /api/v1/projects/:projectId/templates/:templateId
   */
  async getOne(req: NextRequest, projectId: string, templateId: string) {
    try {
      const ctx = getRequestContext(req);
      const template = await templatesRepository.findVisibleById(ctx.tenantId, templateId);
      if (!template) return apiNotFound("Template");
      return apiSuccess({ template });
    } catch (err) {
      return apiFromError(err, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * DELETE /api/v1/projects/:projectId/templates/:templateId
   */
  async remove(req: NextRequest, projectId: string, templateId: string) {
    try {
      const ctx = getRequestContext(req);
      const template = await templatesRepository.findVisibleById(ctx.tenantId, templateId);
      if (!template) return apiNotFound("Template");
      if (template.is_builtin) {
        return apiError("Built-in templates cannot be deleted", 403, "FORBIDDEN");
      }
      const deleted = await templatesRepository.remove(ctx.tenantId, templateId);
      if (!deleted) return apiError("Delete failed", 500, "INTERNAL_ERROR");
      return apiSuccess({ template_id: templateId }, "Template deleted");
    } catch (err) {
      return apiFromError(err, 500, "INTERNAL_ERROR");
    }
  },

  /**
   * POST /api/v1/projects/:projectId/templates/:templateId/apply
   * Create a brand new schedule populated from the template.
   */
  async apply(req: NextRequest, projectId: string, templateId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = applyTemplateSchema.parse(body);

      // Ensure project has a default calendar
      let defaultCal = await calendarsRepository.findDefault(ctx.tenantId, projectId);
      if (!defaultCal) {
        defaultCal = await calendarsRepository.createDefaultStandard(ctx.tenantId, projectId);
      }

      const result = await templatesRepository.applyToNewSchedule(
        ctx.tenantId,
        projectId,
        templateId,
        data.name,
        data.project_start_date,
        data.timezone ?? "UTC",
        defaultCal.id
      );

      // Run full recalculation on the new schedule so all dates are computed
      const recalcResult = await recalculateSchedule(result.schedule.id);

      return apiCreated(
        {
          schedule: result.schedule,
          task_count: result.tasks.length,
          dependency_count: result.dependencies.length,
          recalc: {
            affected: recalcResult.affectedTaskUids.length,
            warnings: recalcResult.warnings,
          },
        },
        "Schedule created from template"
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      if ((err as Error).message === "Template not found")
        return apiNotFound("Template");
      return apiFromError(err, 500, "INTERNAL_ERROR");
    }
  },
};
