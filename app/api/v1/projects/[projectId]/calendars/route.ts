import type { NextRequest } from "next/server";
import { calendarsController } from "@/controllers/calendars.controller";

interface RouteParams {
  params: Promise<{ projectId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return calendarsController.list(req, projectId);
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { projectId } = await params;
  return calendarsController.create(req, projectId);
}