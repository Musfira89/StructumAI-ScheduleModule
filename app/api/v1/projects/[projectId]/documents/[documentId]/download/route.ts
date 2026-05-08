// GET /api/v1/projects/:projectId/documents/:documentId/download
// Returns a 5-minute presigned S3 URL for a document. Document is
// re-checked against caller tenant + project before any URL is issued.

import type { NextRequest } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import pool from "@/db";
import s3 from "@/lib/s3";
import {
  getRequestContext,
  apiSuccess,
  apiError,
  apiNotFound,
  apiFromError,
} from "@/lib/api-response";

const PRESIGN_TTL_SECONDS = 300;
const BUCKET =
  process.env.AWS_BUCKET_NAME ?? process.env.AWS_S3_BUCKET ?? "";

export async function GET(
  request: NextRequest,
  {
    params,
  }: { params: Promise<{ projectId: string; documentId: string }> }
) {
  try {
    if (!BUCKET) {
      return apiError(
        "AWS_BUCKET_NAME / AWS_S3_BUCKET not configured on schedule app",
        500
      );
    }

    const { projectId, documentId } = await params;
    const { tenantId } = getRequestContext(request);

    const { rows } = await pool.query<{
      id: string;
      file_key: string;
      name: string;
      mime_type: string | null;
    }>(
      `SELECT id, file_key, name, mime_type
       FROM public.documents
       WHERE id = $1 AND tenant_id = $2 AND project_id = $3
       LIMIT 1`,
      [documentId, tenantId, projectId]
    );

    if (rows.length === 0) return apiNotFound("Document");
    const doc = rows[0];
    if (!doc.file_key) return apiError("Document has no S3 file_key", 404);

    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: BUCKET, Key: doc.file_key }),
      { expiresIn: PRESIGN_TTL_SECONDS }
    );

    return apiSuccess({
      id: doc.id,
      name: doc.name,
      mime_type: doc.mime_type,
      url,
      expires_in_seconds: PRESIGN_TTL_SECONDS,
    });
  } catch (err) {
    return apiFromError(err);
  }
}
