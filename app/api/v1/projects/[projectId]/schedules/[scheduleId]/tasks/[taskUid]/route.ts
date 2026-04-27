// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]/tasks/[taskUid]
// PATCH  → update task (returns patches + affected_task_uids)
// DELETE → soft-delete task (returns patches for cascaded changes)
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { tasksController } from "@/controllers/tasks.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string; taskUid: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, taskUid } = await params;
  return tasksController.update(req, projectId, scheduleId, taskUid);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId, taskUid } = await params;
  return tasksController.remove(req, projectId, scheduleId, taskUid);
}
