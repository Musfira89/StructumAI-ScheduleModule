// GET  /api/v1/projects  → list projects for the current tenant
// POST /api/v1/projects  → create a project (used by the home picker)
// Reads/writes the `public.projects` table (locally this is the module's own
// seeded table; on the shared platform DB it is the platform's table).

import type { NextRequest } from "next/server";
import pool from "@/db";
import { ensureRuntimeSchema } from "@/db/runtime-schema";
import { ok, fail, getRequestContext, fromError } from "@/lib/api-response";

export async function GET(request: NextRequest) {
  try {
    const { tenantId } = getRequestContext(request);

    // Ensure the schema (and, for local dev, the seeded public.projects table)
    // exists before querying. On the shared platform DB this is a no-op after
    // the first call and never creates a projects table (DB_SCHEMA=schedule).
    await ensureRuntimeSchema();

    const result = await pool.query<{
      id: string;
      name: string;
      status: string;
      location: string | null;
    }>(
      // Explicit `public.` qualifier — schedule's pool sets search_path
      // to `schedule, public`, so unqualified `projects` would search
      // schedule first. We always want the API's projects table.
      `SELECT id, name, status, location
       FROM public.projects
       WHERE tenant_id = $1
         AND status != 'archived'
       ORDER BY
         CASE status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 ELSE 2 END,
         updated_at DESC
       LIMIT 200`,
      [tenantId]
    );

    return ok(result.rows);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "42P01" || code === "42703") {
      console.warn(
        "[GET /api/v1/projects] projects schema not provisioned — returning empty list."
      );
      return ok([], "Schema not provisioned");
    }
    return fromError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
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
      `INSERT INTO public.projects (tenant_id, name, status)
       VALUES ($1, $2, 'active')
       RETURNING id, name, status, location`,
      [tenantId, name.slice(0, 200)]
    );

    return ok(result.rows[0], "Project created");
  } catch (err) {
    return fromError(err);
  }
}
