// DELETE /api/v1/projects/:projectId/tasks/:taskUid/documents/:documentId
// Removes the schedule.task_documents row only; the public.documents
// row and the S3 object are untouched.

import type { NextRequest } from "next/server";
import pool from "@/db";
import {
  getRequestContext,
  apiSuccess,
  apiNotFound,
  apiFromError,
} from "@/lib/api-response";

export async function DELETE(
  request: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      projectId: string;
      taskUid: string;
      documentId: string;
    }>;
  }
) {
  try {
    const { projectId, taskUid, documentId } = await params;
    const { tenantId } = getRequestContext(request);

    const { rowCount } = await pool.query(
      // Constrain by tenant + project via JOIN to schedule.tasks so a
      // caller can't remove rows for tasks they don't own.
      `DELETE FROM task_documents td
       USING tasks t
       WHERE td.task_uid = t.task_uid
         AND td.tenant_id = $1
         AND td.task_uid = $2
         AND td.document_id = $3
         AND t.tenant_id = $1
         AND t.project_id = $4`,
      [tenantId, taskUid, documentId, projectId]
    );

    if (!rowCount) return apiNotFound("Attachment");
    return apiSuccess({ detached: true }, "Document detached");
  } catch (err) {
    return apiFromError(err);
  }
}
