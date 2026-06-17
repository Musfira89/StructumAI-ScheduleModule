// GET /api/v1/projects
// Returns all projects for the current tenant from the shared `projects` table.
// Used by the ProjectSwitcher to populate the search list.

import type { NextRequest } from "next/server";
import pool from "@/db";
import { ok, getRequestContext, fromError } from "@/lib/api-response";

export async function GET(request: NextRequest) {
  try {
    const { tenantId } = getRequestContext(request);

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
