// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/templates/[templateId]
// GET    → get template details
// DELETE → remove template
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { templatesController } from "@/controllers/templates.controller";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RouteParams {
  params: Promise<{ projectId: string; templateId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, templateId } = await params;
  return templatesController.getOne(req, projectId, templateId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, templateId } = await params;
  return templatesController.remove(req, projectId, templateId);
}
