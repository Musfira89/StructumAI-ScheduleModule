import type { NextRequest } from "next/server";
import { importExportController } from "@/controllers/import-export.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return importExportController.export(req, projectId, scheduleId);
}
