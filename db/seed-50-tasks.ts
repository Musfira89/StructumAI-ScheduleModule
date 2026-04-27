// ═══════════════════════════════════════════════════════════════
// SEED — 50-task hierarchy for grid testing
// Run: npx tsx db/seed-50-tasks.ts
// ═══════════════════════════════════════════════════════════════

import pool from "./index";
import { recalculateSchedule } from "@/services/recalc.service";

const TENANT_ID = process.env.DEV_TENANT_ID ?? "tenant_001";
const PROJECT_ID = "11111111-1111-1111-1111-111111111111";

async function seed() {
  const client = await pool.connect();
  try {
    console.log("\n═══ SEEDING 50-TASK HIERARCHY ═══\n");

    // Clean slate for this tenant
    await client.query("DELETE FROM dependencies WHERE tenant_id = $1", [TENANT_ID]);
    await client.query("DELETE FROM tasks WHERE tenant_id = $1", [TENANT_ID]);
    await client.query("DELETE FROM schedules WHERE tenant_id = $1", [TENANT_ID]);
    await client.query("DELETE FROM calendars WHERE tenant_id = $1", [TENANT_ID]);

    // Calendar
    const { rows: [cal] } = await client.query(
      `INSERT INTO calendars (tenant_id, project_id, name, is_default, hours_per_day)
       VALUES ($1, $2, 'Standard', true, 8) RETURNING *`,
      [TENANT_ID, PROJECT_ID]
    );

    // Schedule
    const { rows: [schedule] } = await client.query(
      `INSERT INTO schedules (tenant_id, project_id, name, project_start_date, default_calendar_id)
       VALUES ($1, $2, 'Downtown Office Tower', '2026-04-20', $3) RETURNING *`,
      [TENANT_ID, PROJECT_ID, cal.id]
    );

    console.log(`✓ Schedule: ${schedule.id}`);

    // ── 50-task realistic construction hierarchy ────────────
    //
    // 1. Pre-Construction (summary)
    //   2. Design Approval
    //   3. Permits
    //   4. Site Survey
    //   5. Mobilization
    //   6. Design Complete (milestone)
    // 7. Site Work (summary)
    //   8. Clearing
    //   9. Excavation
    //   10. Utilities
    //   11. Temporary Services
    // 12. Foundation (summary)
    //   13. Formwork
    //   14. Rebar
    //   15. Pour Footings
    //   16. Pour Walls
    //   17. Cure
    //   18. Strip Forms
    //   19. Waterproofing
    //   20. Backfill
    //   21. Foundation Complete (milestone)
    // 22. Structure (summary)
    //   23. Level 1 (sub-summary)
    //     24. Columns
    //     25. Beams
    //     26. Slab
    //   27. Level 2 (sub-summary)
    //     28. Columns
    //     29. Beams
    //     30. Slab
    //   31. Level 3 (sub-summary)
    //     32. Columns
    //     33. Beams
    //     34. Slab
    //   35. Topping Out (milestone)
    // 36. Envelope (summary)
    //   37. Exterior Framing
    //   38. Windows
    //   39. Cladding
    //   40. Roofing
    //   41. Dry-In (milestone)
    // 42. MEP Rough-in (summary)
    //   43. Plumbing
    //   44. Electrical
    //   45. HVAC
    // 46. Interior Finishes (summary)
    //   47. Drywall
    //   48. Paint
    //   49. Flooring
    //   50. Substantial Completion (milestone)

    type TaskSeed = {
      did: number;
      name: string;
      durMin: number;
      isMilestone: boolean;
      parentDid: number | null;
      predecessors?: [number, "FS" | "SS" | "FF" | "SF", number, "d" | "h" | "w"][];
    };

    const D = (days: number) => days * 8 * 60;

    const taskSeeds: TaskSeed[] = [
      { did: 1, name: "Pre-Construction", durMin: 0, isMilestone: false, parentDid: null },
      { did: 2, name: "Design Approval", durMin: D(10), isMilestone: false, parentDid: 1 },
      { did: 3, name: "Permits", durMin: D(8), isMilestone: false, parentDid: 1, predecessors: [[2, "SS", 2, "d"]] },
      { did: 4, name: "Site Survey", durMin: D(3), isMilestone: false, parentDid: 1 },
      { did: 5, name: "Mobilization", durMin: D(2), isMilestone: false, parentDid: 1, predecessors: [[3, "FS", 0, "d"], [4, "FS", 0, "d"]] },
      { did: 6, name: "Design Complete", durMin: 0, isMilestone: true, parentDid: 1, predecessors: [[5, "FF", 0, "d"]] },

      { did: 7, name: "Site Work", durMin: 0, isMilestone: false, parentDid: null },
      { did: 8, name: "Clearing", durMin: D(2), isMilestone: false, parentDid: 7, predecessors: [[5, "FS", 0, "d"]] },
      { did: 9, name: "Excavation", durMin: D(5), isMilestone: false, parentDid: 7, predecessors: [[8, "FS", 0, "d"]] },
      { did: 10, name: "Utilities", durMin: D(4), isMilestone: false, parentDid: 7, predecessors: [[9, "SS", 2, "d"]] },
      { did: 11, name: "Temporary Services", durMin: D(2), isMilestone: false, parentDid: 7, predecessors: [[8, "FS", 0, "d"]] },

      { did: 12, name: "Foundation", durMin: 0, isMilestone: false, parentDid: null },
      { did: 13, name: "Formwork", durMin: D(4), isMilestone: false, parentDid: 12, predecessors: [[9, "FS", 0, "d"]] },
      { did: 14, name: "Rebar", durMin: D(3), isMilestone: false, parentDid: 12, predecessors: [[13, "SS", 1, "d"]] },
      { did: 15, name: "Pour Footings", durMin: D(2), isMilestone: false, parentDid: 12, predecessors: [[14, "FS", 0, "d"]] },
      { did: 16, name: "Pour Walls", durMin: D(3), isMilestone: false, parentDid: 12, predecessors: [[15, "FS", 1, "d"]] },
      { did: 17, name: "Cure", durMin: D(7), isMilestone: false, parentDid: 12, predecessors: [[16, "FS", 0, "d"]] },
      { did: 18, name: "Strip Forms", durMin: D(1), isMilestone: false, parentDid: 12, predecessors: [[17, "FS", 0, "d"]] },
      { did: 19, name: "Waterproofing", durMin: D(2), isMilestone: false, parentDid: 12, predecessors: [[18, "FS", 0, "d"]] },
      { did: 20, name: "Backfill", durMin: D(2), isMilestone: false, parentDid: 12, predecessors: [[19, "FS", 0, "d"]] },
      { did: 21, name: "Foundation Complete", durMin: 0, isMilestone: true, parentDid: 12, predecessors: [[20, "FF", 0, "d"]] },

      { did: 22, name: "Structure", durMin: 0, isMilestone: false, parentDid: null },
      { did: 23, name: "Level 1", durMin: 0, isMilestone: false, parentDid: 22 },
      { did: 24, name: "Columns L1", durMin: D(5), isMilestone: false, parentDid: 23, predecessors: [[21, "FS", 0, "d"]] },
      { did: 25, name: "Beams L1", durMin: D(4), isMilestone: false, parentDid: 23, predecessors: [[24, "FS", 0, "d"]] },
      { did: 26, name: "Slab L1", durMin: D(3), isMilestone: false, parentDid: 23, predecessors: [[25, "FS", 0, "d"]] },
      { did: 27, name: "Level 2", durMin: 0, isMilestone: false, parentDid: 22 },
      { did: 28, name: "Columns L2", durMin: D(5), isMilestone: false, parentDid: 27, predecessors: [[26, "FS", 2, "d"]] },
      { did: 29, name: "Beams L2", durMin: D(4), isMilestone: false, parentDid: 27, predecessors: [[28, "FS", 0, "d"]] },
      { did: 30, name: "Slab L2", durMin: D(3), isMilestone: false, parentDid: 27, predecessors: [[29, "FS", 0, "d"]] },
      { did: 31, name: "Level 3", durMin: 0, isMilestone: false, parentDid: 22 },
      { did: 32, name: "Columns L3", durMin: D(5), isMilestone: false, parentDid: 31, predecessors: [[30, "FS", 2, "d"]] },
      { did: 33, name: "Beams L3", durMin: D(4), isMilestone: false, parentDid: 31, predecessors: [[32, "FS", 0, "d"]] },
      { did: 34, name: "Slab L3", durMin: D(3), isMilestone: false, parentDid: 31, predecessors: [[33, "FS", 0, "d"]] },
      { did: 35, name: "Topping Out", durMin: 0, isMilestone: true, parentDid: 22, predecessors: [[34, "FF", 0, "d"]] },

      { did: 36, name: "Envelope", durMin: 0, isMilestone: false, parentDid: null },
      { did: 37, name: "Exterior Framing", durMin: D(8), isMilestone: false, parentDid: 36, predecessors: [[35, "FS", 0, "d"]] },
      { did: 38, name: "Windows", durMin: D(5), isMilestone: false, parentDid: 36, predecessors: [[37, "SS", 3, "d"]] },
      { did: 39, name: "Cladding", durMin: D(10), isMilestone: false, parentDid: 36, predecessors: [[37, "FS", 0, "d"]] },
      { did: 40, name: "Roofing", durMin: D(6), isMilestone: false, parentDid: 36, predecessors: [[37, "FS", 0, "d"]] },
      { did: 41, name: "Dry-In", durMin: 0, isMilestone: true, parentDid: 36, predecessors: [[39, "FF", 0, "d"], [40, "FF", 0, "d"]] },

      { did: 42, name: "MEP Rough-in", durMin: 0, isMilestone: false, parentDid: null },
      { did: 43, name: "Plumbing", durMin: D(8), isMilestone: false, parentDid: 42, predecessors: [[41, "FS", 0, "d"]] },
      { did: 44, name: "Electrical", durMin: D(7), isMilestone: false, parentDid: 42, predecessors: [[41, "FS", 0, "d"]] },
      { did: 45, name: "HVAC", durMin: D(9), isMilestone: false, parentDid: 42, predecessors: [[41, "FS", 0, "d"]] },

      { did: 46, name: "Interior Finishes", durMin: 0, isMilestone: false, parentDid: null },
      { did: 47, name: "Drywall", durMin: D(6), isMilestone: false, parentDid: 46, predecessors: [[43, "FS", 0, "d"], [44, "FS", 0, "d"], [45, "FS", 0, "d"]] },
      { did: 48, name: "Paint", durMin: D(5), isMilestone: false, parentDid: 46, predecessors: [[47, "FS", 0, "d"]] },
      { did: 49, name: "Flooring", durMin: D(4), isMilestone: false, parentDid: 46, predecessors: [[48, "FS", 0, "d"]] },
      { did: 50, name: "Substantial Completion", durMin: 0, isMilestone: true, parentDid: 46, predecessors: [[49, "FF", 0, "d"]] },
    ];

    const uidMap = new Map<number, string>();
    let sortOrder = 1;

    // Insert tasks in declaration order
    for (const seed of taskSeeds) {
      const parentUid = seed.parentDid ? uidMap.get(seed.parentDid) : null;

      // Compute outline level by walking parent chain
      let outlineLevel = 0;
      let p = parentUid;
      while (p) {
        outlineLevel++;
        const parentSeed = taskSeeds.find(
          (s) => uidMap.get(s.did) === p
        );
        p = parentSeed?.parentDid ? uidMap.get(parentSeed.parentDid) ?? null : null;
      }

      const { rows: [task] } = await client.query(
        `INSERT INTO tasks (
          schedule_id, tenant_id, project_id, display_id,
          name, duration_minutes, is_milestone, is_summary,
          parent_id, sort_order, outline_level
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, $9, $10)
         RETURNING task_uid`,
        [
          schedule.id,
          TENANT_ID,
          PROJECT_ID,
          seed.did,
          seed.name,
          seed.durMin,
          seed.isMilestone,
          parentUid,
          sortOrder++,
          outlineLevel,
        ]
      );
      uidMap.set(seed.did, task.task_uid);
    }
    console.log(`✓ ${taskSeeds.length} tasks inserted`);

    // Insert dependencies
    let depCount = 0;
    for (const seed of taskSeeds) {
      if (!seed.predecessors) continue;
      for (const [predDid, type, lag, unit] of seed.predecessors) {
        await client.query(
          `INSERT INTO dependencies (
            schedule_id, tenant_id, project_id,
            predecessor_task_uid, successor_task_uid,
            link_type, lag_value, lag_unit
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            schedule.id,
            TENANT_ID,
            PROJECT_ID,
            uidMap.get(predDid),
            uidMap.get(seed.did),
            type,
            lag,
            unit,
          ]
        );
        depCount++;
      }
    }
    console.log(`✓ ${depCount} dependencies inserted`);

    // Recalculate
    console.log(`\n── Recalculating ──`);
    const result = await recalculateSchedule(schedule.id);
    console.log(`✓ ${result.affectedTaskUids.length} tasks computed`);

    if (result.warnings.length > 0) {
      console.log(`⚠ ${result.warnings.length} warnings`);
    }

    console.log(`\n═══ SEED COMPLETE ═══\n`);
    console.log(`→ Open: http://localhost:3000/schedule/${PROJECT_ID}/${schedule.id}`);
    console.log(``);
  } catch (err) {
    console.error("✗ Seed failed:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch(() => process.exit(1));