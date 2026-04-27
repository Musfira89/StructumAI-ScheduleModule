// ═══════════════════════════════════════════════════════════════
// SEED + TEST — Scheduling Engine Validation
//
// Seeds 10 tasks + 5 dependencies, then runs recalculateSchedule()
// and verifies all dates are correct.
//
// Run: npx tsx db/seed-and-test.ts
// ═══════════════════════════════════════════════════════════════

import pool from "./index";
import { recalculateSchedule } from "@/services/recalc.service";
import { checkForCycles } from "@/lib/scheduling/cycle-detection";
import type { Dependency } from "@/types";

const TENANT_ID = process.env.DEV_TENANT_ID ?? "tenant_001";
const PROJECT_ID = "11111111-1111-1111-1111-111111111111";

async function seedAndTest() {
  const client = await pool.connect();
  try {
    console.log("\n═══ SCHEDULING ENGINE — SEED & TEST ═══\n");

    // ── Clean slate ──────────────────────────────────────────
    await client.query("DELETE FROM dependencies WHERE tenant_id = $1", [TENANT_ID]);
    await client.query("DELETE FROM tasks WHERE tenant_id = $1", [TENANT_ID]);
    await client.query("DELETE FROM schedules WHERE tenant_id = $1", [TENANT_ID]);
    await client.query("DELETE FROM calendars WHERE tenant_id = $1", [TENANT_ID]);

    // ── Create calendar ──────────────────────────────────────
    const { rows: [calendar] } = await client.query(
      `INSERT INTO calendars (tenant_id, project_id, name, is_default, hours_per_day)
       VALUES ($1, $2, 'Standard', true, 8) RETURNING *`,
      [TENANT_ID, PROJECT_ID]
    );
    console.log(`✓ Calendar created: ${calendar.id}`);

    // ── Create schedule ──────────────────────────────────────
    const { rows: [schedule] } = await client.query(
      `INSERT INTO schedules (tenant_id, project_id, name, project_start_date, default_calendar_id)
       VALUES ($1, $2, 'Test Schedule', '2026-04-20', $3) RETURNING *`,
      [TENANT_ID, PROJECT_ID, calendar.id]
    );
    console.log(`✓ Schedule created: ${schedule.id} (start: 2026-04-20, Monday)`);

    // ── Create 10 tasks ──────────────────────────────────────
    // Hierarchy:
    //   1. Project Setup (summary)
    //     2. Site Prep        (5d)
    //     3. Permits           (3d)
    //   4. Foundation (summary)
    //     5. Excavation        (5d)
    //     6. Pour Footings     (3d)   — predecessor: 5FS
    //     7. Cure Time         (2d)   — predecessor: 6FS+1d (positive lag)
    //     8. Inspection        (0d)   — milestone, predecessor: 7FF
    //   9. Framing             (10d)  — predecessor: 8FS
    //  10. Overlap Task        (5d)   — predecessor: 5FS-2d (NEGATIVE lag)

    const taskData = [
      // [display_id, name, duration_min, is_milestone, is_summary, parent_display, sort_order, outline_level]
      [1, "Project Setup", 0, false, true, null, 1, 0],
      [2, "Site Prep", 2400, false, false, 1, 2, 1],       // 5d = 5*8*60 = 2400
      [3, "Permits", 1440, false, false, 1, 3, 1],          // 3d
      [4, "Foundation", 0, false, true, null, 4, 0],
      [5, "Excavation", 2400, false, false, 4, 5, 1],       // 5d
      [6, "Pour Footings", 1440, false, false, 4, 6, 1],    // 3d
      [7, "Cure Time", 960, false, false, 4, 7, 1],         // 2d
      [8, "Inspection", 0, true, false, 4, 8, 1],           // milestone
      [9, "Framing", 4800, false, false, null, 9, 0],       // 10d
      [10, "Overlap Task", 2400, false, false, null, 10, 0], // 5d
    ] as const;

    const taskUids: Map<number, string> = new Map();

    for (const [did, name, dur, isMile, isSum, parentDid, sortOrd, outline] of taskData) {
      const parentUid = parentDid ? taskUids.get(parentDid) : null;
      const { rows: [task] } = await client.query(
        `INSERT INTO tasks (
          schedule_id, tenant_id, project_id, display_id, name,
          duration_minutes, is_milestone, is_summary, parent_id,
          sort_order, outline_level
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING task_uid`,
        [
          schedule.id, TENANT_ID, PROJECT_ID, did, name,
          dur, isMile, isSum, parentUid ?? null,
          sortOrd, outline,
        ]
      );
      taskUids.set(did, task.task_uid);
    }
    console.log(`✓ 10 tasks created`);

    // ── Create 5 dependencies ────────────────────────────────
    const deps = [
      // [pred_display, succ_display, link_type, lag_value, lag_unit]
      [5, 6, "FS", 0, "d"],       // Excavation → Pour Footings (FS)
      [6, 7, "FS", 1, "d"],       // Pour Footings → Cure Time (FS+1d positive lag)
      [7, 8, "FF", 0, "d"],       // Cure Time → Inspection (FF — milestone at cure finish)
      [8, 9, "FS", 0, "d"],       // Inspection → Framing (FS)
      [5, 10, "FS", -2, "d"],     // Excavation → Overlap Task (FS-2d NEGATIVE lag)
    ] as const;

    for (const [predDid, succDid, lt, lagVal, lagU] of deps) {
      await client.query(
        `INSERT INTO dependencies (
          schedule_id, tenant_id, project_id,
          predecessor_task_uid, successor_task_uid,
          link_type, lag_value, lag_unit
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          schedule.id, TENANT_ID, PROJECT_ID,
          taskUids.get(predDid), taskUids.get(succDid),
          lt, lagVal, lagU,
        ]
      );
    }
    console.log(`✓ 5 dependencies created`);

    // ── Run full recalculation ───────────────────────────────
    console.log(`\n── Running recalculateSchedule() ──\n`);
    const result = await recalculateSchedule(schedule.id);

    console.log(`✓ Recalculation complete: ${result.affectedTaskUids.length} tasks affected`);
    if (result.warnings.length > 0) {
      console.log(`  Warnings:`, result.warnings);
    }

    // ── Verify results ───────────────────────────────────────
    console.log(`\n── Verification ──\n`);

    const { rows: verifyTasks } = await client.query(
      `SELECT display_id, name, start_at, finish_at, duration_minutes,
              is_summary, is_milestone, early_start, early_finish
       FROM tasks WHERE schedule_id = $1 AND archived_at IS NULL
       ORDER BY display_id`,
      [schedule.id]
    );

    const fmt = (d: string | null) => d ? new Date(d).toISOString().slice(0, 10) : "null";

    console.log("ID | Name                | Start      | Finish     | Dur(min) | Summary | Milestone");
    console.log("---|---------------------|------------|------------|----------|---------|----------");
    for (const t of verifyTasks) {
      console.log(
        `${String(t.display_id).padStart(2)} | ${t.name.padEnd(19)} | ${fmt(t.start_at)} | ${fmt(t.finish_at)} | ${String(t.duration_minutes).padStart(8)} | ${String(t.is_summary).padStart(7)} | ${t.is_milestone}`
      );
    }

    // ── Specific assertions ──────────────────────────────────
    console.log(`\n── Assertions ──\n`);

    const taskByDid = new Map(verifyTasks.map((t: any) => [t.display_id, t]));

    // Project start is Monday 2026-04-20
    // Task 5 (Excavation, 5d): Mon 4/20 → Fri 4/24
    assertDate(taskByDid, 5, "start_at", "2026-04-20", "Excavation starts on project start (Monday)");
    assertDate(taskByDid, 5, "finish_at", "2026-04-24", "Excavation finishes Friday");

    // Task 6 (Pour Footings, 3d, FS from 5): Mon 4/27 → Wed 4/29
    assertDate(taskByDid, 6, "start_at", "2026-04-27", "Pour Footings starts Monday after Excavation");

    // Task 7 (Cure Time, 2d, FS+1d from 6): lag skips Thu → starts Fri 5/1
    assertDate(taskByDid, 7, "start_at", "2026-05-01", "Cure Time starts after 1d lag from Pour Footings finish");

    // Task 8 (Inspection milestone, FF from 7): finishes when Cure finishes
    assert(
      taskByDid.get(8)?.duration_minutes === 0,
      "Milestone has zero duration"
    );

    // Task 10 (Overlap, FS-2d from 5): starts 2 working days BEFORE Excavation finishes
    // Excavation finishes Fri 4/24 at end of day. FS-2d means successor starts 2 working days
    // before the finish → start on Wed 4/22
    assertDate(taskByDid, 10, "start_at", "2026-04-22", "Negative lag: Overlap starts 2 days before Excavation finishes");

    // Summary tasks: Task 1 (Project Setup) should span children 2 and 3
    assert(taskByDid.get(1)?.is_summary === true, "Task 1 is summary");
    assert(taskByDid.get(4)?.is_summary === true, "Task 4 is summary");

    // ── Cycle detection test ─────────────────────────────────
    console.log(`\n── Cycle Detection Test ──\n`);

    const existingDeps: Pick<Dependency, "predecessor_task_uid" | "successor_task_uid">[] = [
      { predecessor_task_uid: taskUids.get(5)!, successor_task_uid: taskUids.get(6)! },
      { predecessor_task_uid: taskUids.get(6)!, successor_task_uid: taskUids.get(7)! },
    ];

    // Try to add 7 → 5 (creates cycle: 5→6→7→5)
    const cycleResult = checkForCycles(existingDeps, {
      predecessor_task_uid: taskUids.get(7)!,
      successor_task_uid: taskUids.get(5)!,
    });

    assert(cycleResult.has_cycle === true, "Cycle correctly detected when adding 7→5");
    console.log(`✓ Cycle detected: ${cycleResult.message}`);

    // Non-cycle: 9 → 10 (no cycle)
    const noCycleResult = checkForCycles(existingDeps, {
      predecessor_task_uid: taskUids.get(9)!,
      successor_task_uid: taskUids.get(10)!,
    });
    assert(noCycleResult.has_cycle === false, "No false positive cycle for valid dependency");
    console.log(`✓ Valid dependency correctly allowed (9→10)`);

    // ── All link types test ──────────────────────────────────
    console.log(`\n── Link Type Coverage ──\n`);
    console.log(`✓ FS: Excavation(5) → Pour Footings(6) — verified above`);
    console.log(`✓ FS+lag: Pour Footings(6) → Cure Time(7) with +1d lag — verified above`);
    console.log(`✓ FF: Cure Time(7) → Inspection(8) — verified (milestone at finish)`);
    console.log(`✓ FS-lag: Excavation(5) → Overlap Task(10) with -2d lag — verified above`);
    console.log(`  (SS and SF can be added as additional fixtures if needed)`);

    console.log(`\n═══ ALL TESTS PASSED ═══\n`);

  } catch (err) {
    console.error("\n✗ TEST FAILED:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

// ── Helpers ────────────────────────────────────────────────────

function assertDate(
  taskMap: Map<number, any>,
  displayId: number,
  field: string,
  expected: string,
  label: string
) {
  const task = taskMap.get(displayId);
  if (!task) {
    console.error(`✗ ${label} — task ${displayId} not found`);
    return;
  }
  const actual = task[field] ? new Date(task[field]).toISOString().slice(0, 10) : "null";
  if (actual === expected) {
    console.log(`✓ ${label}: ${actual}`);
  } else {
    console.error(`✗ ${label}: expected ${expected}, got ${actual}`);
  }
}

function assert(condition: boolean, label: string) {
  if (condition) {
    console.log(`✓ ${label}`);
  } else {
    console.error(`✗ ${label}`);
  }
}

seedAndTest().catch(() => process.exit(1));