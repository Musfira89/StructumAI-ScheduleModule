// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]
// GET    → get schedule details
// PATCH  → update schedule (name, project_start_date, view_state)
// DELETE → archive schedule
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { schedulesController } from "@/controllers/schedules.controller";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return schedulesController.getOne(req, projectId, scheduleId);
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return schedulesController.update(req, projectId, scheduleId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return schedulesController.remove(req, projectId, scheduleId);
}
