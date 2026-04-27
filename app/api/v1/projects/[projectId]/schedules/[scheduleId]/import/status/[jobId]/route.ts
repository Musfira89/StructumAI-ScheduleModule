import type { NextRequest } from "next/server";
import { importExportController } from "@/controllers/import-export.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string; jobId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, jobId } = await params;
  return importExportController.importStatus(req, projectId, scheduleId, jobId);
}
