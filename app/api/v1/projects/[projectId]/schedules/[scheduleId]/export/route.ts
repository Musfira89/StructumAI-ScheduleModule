import type { NextRequest } from "next/server";
import { importExportController } from "@/controllers/import-export.controller";

// PDF rendering uses pdfkit, which depends on Node.js Buffer/Stream
// APIs that aren't available on the edge runtime. Export endpoints also
// upload to S3 via the AWS SDK which has the same constraint.
export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return importExportController.export(req, projectId, scheduleId);
}
