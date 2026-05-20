import pool from "./index";

const TENANT_ID =
  process.env.DEV_TENANT_ID ?? "00000000-0000-0000-0000-000000000001";
const PROJECT_ID = "11111111-1111-1111-1111-111111111111";

async function seed() {
  const client = await pool.connect();
  try {
    const { rows: scheds } = await client.query(
      "SELECT id FROM schedules WHERE tenant_id=$1 AND project_id=$2 LIMIT 1",
      [TENANT_ID, PROJECT_ID]
    );
    if (scheds.length === 0) throw new Error("No schedule found");
    const scheduleId = scheds[0].id;

    const { rows: maxRows } = await client.query(
      `SELECT COALESCE(MAX(display_id),0) AS max_disp,
              COALESCE(MAX(sort_order),0) AS max_sort
       FROM tasks WHERE schedule_id=$1`,
      [scheduleId]
    );
    let nextDisp = Number(maxRows[0].max_disp) + 1;
    let nextSort = Number(maxRows[0].max_sort) + 1000;

    for (let i = 1; i <= 6; i++) {
      await client.query(
        `INSERT INTO tasks
         (tenant_id, project_id, schedule_id, name, display_id, sort_order,
          outline_level, parent_id, duration_minutes, start_at, finish_at,
          constraint_type, percent_complete, is_milestone, is_summary,
          is_critical, is_long_lead, is_permit_inspection)
         VALUES ($1,$2,$3,$4,$5,$6,0,NULL,2400,
                 '2026-04-20T08:00:00Z','2026-04-24T17:00:00Z',
                 'ASAP',0,false,false,false,false,false)`,
        [
          TENANT_ID,
          PROJECT_ID,
          scheduleId,
          `Indent Test ${i}`,
          nextDisp++,
          nextSort,
        ]
      );
      nextSort += 1000;
    }
    console.log("✓ 6 sibling tasks added at top level for indent testing");
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((e) => {
  console.error(e);
  process.exit(1);
});
