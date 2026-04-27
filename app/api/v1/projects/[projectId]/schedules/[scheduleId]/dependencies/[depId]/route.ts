// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]/dependencies/[depId]
// PATCH  → update dependency (type, lag)
// DELETE → remove dependency
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { dependenciesController } from "@/controllers/dependencies.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string; depId: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, depId } = await params;
  return dependenciesController.update(req, projectId, scheduleId, depId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, depId } = await params;
  return dependenciesController.remove(req, projectId, scheduleId, depId);
}
