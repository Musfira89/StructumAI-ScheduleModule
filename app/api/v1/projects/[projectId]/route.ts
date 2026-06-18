// PATCH /api/v1/projects/[projectId]  → rename a project (used by the home picker)
// Scoped to the caller's tenant. Targets the same `public.projects` table the
// GET/POST handlers use.

import type { NextRequest } from "next/server";
import pool from "@/db";
import { ensureRuntimeSchema } from "@/db/runtime-schema";
import { ok, fail, getRequestContext, fromError } from "@/lib/api-response";

interface RouteParams {
  params: Promise<{ projectId: string }>;
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { projectId } = await params;
    const { tenantId } = getRequestContext(request);
    const body = (await request.json().catch(() => ({}))) as { name?: string };
    const name = (body.name ?? "").trim();
    if (!name) return fail("Project name is required", 422, "VALIDATION_ERROR");

    await ensureRuntimeSchema();

    const result = await pool.query<{
      id: string;
      name: string;
      status: string;
      location: string | null;
    }>(
      `UPDATE public.projects
       SET name = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND tenant_id = $3
       RETURNING id, name, status, location`,
      [name.slice(0, 200), projectId, tenantId]
    );

    if (result.rowCount === 0) return fail("Project not found", 404, "NOT_FOUND");
    return ok(result.rows[0], "Project renamed");
  } catch (err) {
    return fromError(err);
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { projectId } = await params;
    const { tenantId } = getRequestContext(request);

    await ensureRuntimeSchema();

    // Soft delete: archive so it drops out of the picker (GET filters
    // status != 'archived') without destroying any schedule data underneath.
    const result = await pool.query(
      `UPDATE public.projects
       SET status = 'archived', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND tenant_id = $2
       RETURNING id`,
      [projectId, tenantId]
    );

    if (result.rowCount === 0) return fail("Project not found", 404, "NOT_FOUND");
    return ok({ id: projectId }, "Project deleted");
  } catch (err) {
    return fromError(err);
  }
}
