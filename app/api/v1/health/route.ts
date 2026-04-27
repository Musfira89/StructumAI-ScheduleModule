// ═══════════════════════════════════════════════════════════════
// ROUTE: /api/v1/health
// Quick DB connectivity + schedule existence check
// ═══════════════════════════════════════════════════════════════

import pool from "@/db";

export async function GET() {
  try {
    // Test DB connectivity
    const { rows } = await pool.query("SELECT 1 AS ok");
    if (!rows[0]?.ok) {
      return Response.json({ status: "error", message: "DB query failed" }, { status: 500 });
    }

    // Check if tables exist
    const { rows: tables } = await pool.query(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('schedules', 'tasks', 'dependencies', 'calendars')
      ORDER BY table_name
    `);

    // Check if any schedules exist
    const { rows: schedules } = await pool.query(
      `SELECT id, project_id, name FROM schedules WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 5`
    );

    return Response.json({
      status: "ok",
      db: "connected",
      tables: tables.map((t: any) => t.table_name),
      schedules: schedules.map((s: any) => ({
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