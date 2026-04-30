// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/health
//
// Connectivity check + schedule existence. The rest of the API reads
// from the JSON store (readData), so this endpoint MUST read from the
// same source — otherwise the homepage redirect can hand back a
// schedule URL that the JSON store has never heard of and we get
// 404 storms on /tasks and /dependencies.
// ═══════════════════════════════════════════════════════════════

import { readData } from "@/hooks";

export async function GET() {
  try {
    const data = await readData();
    const schedules = (data.schedules ?? [])
      .filter((schedule) => !schedule.archived_at)
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))
      .slice(0, 5);

    return Response.json({
      status: "ok",
      db: "json",
      tables: ["schedules", "tasks", "dependencies", "calendars"],
      schedules: schedules.map((s) => ({
        id: s.id,
        project_id: s.project_id,
        name: s.name,
        url: `/schedule/${s.project_id}/${s.id}`,
      })),
    });
  } catch (err) {
    return Response.json(
      { status: "error", message: (err as Error).message },
      { status: 500 }
    );
  }
}