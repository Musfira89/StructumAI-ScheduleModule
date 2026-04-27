// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]/recalculate
// POST → Manual full-schedule recalculation
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { schedulesController } from "@/controllers/schedules.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return schedulesController.recalculate(req, projectId, scheduleId);
}
