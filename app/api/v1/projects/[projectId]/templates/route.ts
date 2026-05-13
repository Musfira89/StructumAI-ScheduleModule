// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/templates
// GET  → list all templates
// POST → save schedule as template
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { templatesController } from "@/controllers/templates.controller";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RouteParams {
  params: Promise<{ projectId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return templatesController.list(req, projectId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return templatesController.create(req, projectId);
}
