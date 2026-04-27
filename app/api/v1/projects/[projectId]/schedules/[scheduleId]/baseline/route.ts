import type { NextRequest } from "next/server";
import { baselinesController } from "@/controllers/baselines.controller";

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return baselinesController.get(req, projectId, scheduleId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return baselinesController.save(req, projectId, scheduleId);
}
