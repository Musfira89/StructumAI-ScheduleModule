import type { NextRequest } from "next/server";
import { viewsController } from "@/controllers/views.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string; viewId: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, viewId } = await params;
  return viewsController.update(req, projectId, scheduleId, viewId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, viewId } = await params;
  return viewsController.remove(req, projectId, scheduleId, viewId);
}
