// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/schedules/[scheduleId]/dependencies
// GET  → list all dependencies
// POST → create dependency (with cycle check)
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { dependenciesController } from "@/controllers/dependencies.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return dependenciesController.list(req, projectId, scheduleId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return dependenciesController.create(req, projectId, scheduleId);
}
