// GET /api/v1/projects/:projectId/documents
// Lists docs the user can attach to a schedule task. Reads public.documents
// directly (qualified explicitly because schedule's pool sets search_path
// to schedule, public).

import type { NextRequest } from "next/server";
import pool from "@/db";
import {
  getRequestContext,
  apiSuccess,
  apiFromError,
} from "@/lib/api-response";

interface DocumentListItem {
  id: string;
  name: string;
  original_name: string | null;
  mime_type: string | null;
  file_size: number | null;
  page_count: number | null;
  status: string | null;
  document_type: string | null;
  created_at: string;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  try {
    const { projectId } = await params;
    const { tenantId } = getRequestContext(request);
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim();

    const args: unknown[] = [tenantId, projectId];
    let where = `tenant_id = $1 AND project_id = $2`;
    if (q) {
      args.push(`%${q}%`);
      where += ` AND (name ILIKE $${args.length} OR original_name ILIKE $${args.length})`;
    }

    const { rows } = await pool.query<DocumentListItem>(
      `SELECT id, name, original_name, mime_type, file_size, page_count,
              status, document_type, created_at
       FROM public.documents
       WHERE ${where}
       ORDER BY created_at DESC
       LIMIT 200`,
      args
    );

    return apiSuccess(rows);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "42P01" || code === "42703") {
      console.warn(
        "[GET /api/v1/projects/:id/documents] public.documents not provisioned",
        code
      );
      return apiSuccess([], "public.documents not provisioned");
    }
    return apiFromError(err);
  }
}
