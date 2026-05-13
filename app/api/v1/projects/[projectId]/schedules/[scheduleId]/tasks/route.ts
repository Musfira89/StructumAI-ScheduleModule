// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]/tasks
// GET    → list all tasks in schedule
// POST   → create task (returns patches + affected_task_uids)
// PATCH  → reorder tasks (action=reorder_by_date)
// DELETE → bulk delete tasks by task_uids in body
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { tasksController } from "@/controllers/tasks.controller";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return tasksController.list(req, projectId, scheduleId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return tasksController.create(req, projectId, scheduleId);
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return tasksController.patch(req, projectId, scheduleId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return tasksController.bulkRemove(req, projectId, scheduleId);
}
