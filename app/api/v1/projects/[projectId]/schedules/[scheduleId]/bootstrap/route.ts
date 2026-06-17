import type { NextRequest } from "next/server";
import { schedulesController } from "@/controllers/schedules.controller";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface RouteParams {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, scheduleId } = await params;
  return schedulesController.bootstrap(req, projectId, scheduleId);
}
