// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules
// GET  → list schedules for project
// POST → create a new schedule
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { schedulesController } from "@/controllers/schedules.controller";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RouteParams {
  params: Promise<{ projectId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return schedulesController.list(req, projectId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return schedulesController.create(req, projectId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return schedulesController.removeAll(req, projectId);
}
