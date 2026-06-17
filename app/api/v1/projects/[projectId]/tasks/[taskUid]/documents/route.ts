// GET  /api/v1/projects/:projectId/tasks/:taskUid/documents
// POST /api/v1/projects/:projectId/tasks/:taskUid/documents  { document_id }
//
// Schedule keeps task ↔ document links in schedule.task_documents. The
// document row is owned by the API in public.documents; we never copy it.

import type { NextRequest } from "next/server";
import pool from "@/db";
import {
  getRequestContext,
  apiSuccess,
  apiCreated,
  apiError,
  apiNotFound,
  apiFromError,
} from "@/lib/api-response";

interface AttachedDocumentRow {
  link_id: string;
  document_id: string;
  attached_by: string;
  attached_at: string;
  name: string;
  original_name: string | null;
  mime_type: string | null;
  file_size: number | null;
  page_count: number | null;
  status: string | null;
  document_type: string | null;
}

async function ensureTaskInScope(
  tenantId: string,
  projectId: string,
  taskUid: string
) {
  const { rows } = await pool.query(
    // Unqualified `tasks` resolves to schedule.tasks via search_path.
    `SELECT task_uid FROM tasks
     WHERE task_uid = $1 AND tenant_id = $2 AND project_id = $3
     LIMIT 1`,
    [taskUid, tenantId, projectId]
  );
  return rows.length > 0;
}

async function ensureDocInScope(
  tenantId: string,
  projectId: string,
  documentId: string
) {
  const { rows } = await pool.query(
    `SELECT id FROM public.documents
     WHERE id = $1 AND tenant_id = $2 AND project_id = $3
     LIMIT 1`,
    [documentId, tenantId, projectId]
  );
  return rows.length > 0;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; taskUid: string }> }
) {
  try {
    const { projectId, taskUid } = await params;
    const { tenantId } = getRequestContext(request);

    if (!(await ensureTaskInScope(tenantId, projectId, taskUid))) {
      return apiNotFound("Task");
    }

    const { rows } = await pool.query<AttachedDocumentRow>(
      `SELECT
         td.id            AS link_id,
         td.document_id   AS document_id,
         td.attached_by   AS attached_by,
         td.created_at    AS attached_at,
         d.name,
         d.original_name,
         d.mime_type,
         d.file_size,
         d.page_count,
         d.status,
         d.document_type
       FROM task_documents td
       JOIN public.documents d ON d.id = td.document_id
       WHERE td.task_uid = $1
         AND td.tenant_id = $2
       ORDER BY td.created_at DESC`,
      [taskUid, tenantId]
    );

    return apiSuccess(rows);
  } catch (err) {
    return apiFromError(err);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; taskUid: string }> }
) {
  try {
    const { projectId, taskUid } = await params;
    const { tenantId, userId } = getRequestContext(request);

    const body = (await request.json().catch(() => ({}))) as {
      document_id?: unknown;
    };
    const documentId = body.document_id;
    if (typeof documentId !== "string" || !documentId) {
      return apiError("document_id is required", 400);
    }

    const [taskOk, docOk] = await Promise.all([
      ensureTaskInScope(tenantId, projectId, taskUid),
      ensureDocInScope(tenantId, projectId, documentId),
    ]);
    if (!taskOk) return apiNotFound("Task");
    if (!docOk) return apiNotFound("Document");

    const { rows } = await pool.query<{
      id: string;
      task_uid: string;
      document_id: string;
      attached_by: string;
      created_at: string;
    }>(
      `INSERT INTO task_documents (tenant_id, task_uid, document_id, attached_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (task_uid, document_id) DO UPDATE
         SET created_at = task_documents.created_at
       RETURNING id, task_uid, document_id, attached_by, created_at`,
      [tenantId, taskUid, documentId, userId]
    );

    return apiCreated(rows[0], "Document attached");
  } catch (err) {
    return apiFromError(err);
  }
}
