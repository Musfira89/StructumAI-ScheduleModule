import type { NextRequest } from "next/server";
import { viewsController } from "@/controllers/views.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return viewsController.list(req, projectId, scheduleId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return viewsController.create(req, projectId, scheduleId);
}
