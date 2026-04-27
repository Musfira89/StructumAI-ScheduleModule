// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]/tasks/[taskUid]/predecessors
// PATCH → sync predecessor string ("5FS+2d,7SS") to dependencies table
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { predecessorEditController } from "@/controllers/predecessor-edit.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string; taskUid: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, taskUid } = await params;
  return predecessorEditController.update(req, projectId, scheduleId, taskUid);
}
