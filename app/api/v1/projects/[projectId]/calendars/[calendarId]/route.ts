import type { NextRequest } from "next/server";
import { calendarsController } from "@/controllers/calendars.controller";

interface RouteParams {
  params: Promise<{ projectId: string; calendarId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { projectId, calendarId } = await params;
  return calendarsController.getOne(req, projectId, calendarId);
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { projectId, calendarId } = await params;
  return calendarsController.update(req, projectId, calendarId);
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { projectId, calendarId } = await params;
  return calendarsController.remove(req, projectId, calendarId);
}