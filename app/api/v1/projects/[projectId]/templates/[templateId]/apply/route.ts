// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/projects/[projectId]/templates/[templateId]/apply
// POST → create a new schedule from template
// ═══════════════════════════════════════════════════════════════

import type { NextRequest } from "next/server";
import { templatesController } from "@/controllers/templates.controller";

interface RouteParams {
  params: Promise<{ projectId: string; templateId: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, templateId } = await params;
  return templatesController.apply(req, projectId, templateId);
}
