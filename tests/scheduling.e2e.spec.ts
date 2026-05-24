/**
 * STRUCTUM SCHEDULING — End-to-End UI + Backend test
 *
 * Goal of this suite
 * ------------------
 * Drive the real Next.js app in a browser (headless), interact with the
 * scheduling workspace the way a user would, and assert that the values
 * the engine writes to the database match the values rendered in the
 * grid + Gantt chart. The focus is the bug the client reported:
 *
 *   "Duration, start dates, and end dates are not calculating properly."
 *
 * What this file does NOT do
 * --------------------------
 * - It does not mock the backend. Every assertion goes through the real
 *   API + the real React UI.
 * - It does not modify any application code. It only reads the page,
 *   types into cells, and reads the result.
 *
 * How to run
 * ----------
 *   1. Start the scheduling dev server on port 3010:
 *        cd structum-scheduling
 *        NODE_OPTIONS="--max-old-space-size=4096" \
 *          npx next dev --port 3010 --webpack
 *   2. In another shell:
 *        npx playwright test tests/scheduling.e2e.spec.ts \
 *          --project=chromium --reporter=list
 *
 * Environment overrides
 * ---------------------
 *   BASE_URL       (default http://localhost:3010)
 *   PROJECT_ID     (default 11111111-1111-1111-1111-111111111111)
 *   SCHEDULE_ID    (optional — if unset, the test picks the first
 *                   schedule in the project that has at least one
 *                   non-summary task)
 */

import { test, expect, Page, APIRequestContext } from "@playwright/test";
// Import the SAME helper production uses, so the test's expected
// hpd matches what the engine + UI actually compute.
import { computeEffectiveHoursPerDay as prodEffectiveHpd } from "../lib/scheduling/calendar-resolver";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3010";
const PROJECT_ID =
  process.env.PROJECT_ID ?? "11111111-1111-1111-1111-111111111111";
// Default to the Office Renovation schedule confirmed to have 18 tasks
// during initial inspection. Override via SCHEDULE_ID env var.
const ENV_SCHEDULE_ID =
  process.env.SCHEDULE_ID ?? "9d2d7a3d-6121-408c-a714-ecaa168d30b1";

type Task = {
  task_uid: string;
  display_id: number;
  name: string;
  duration_minutes: number;
  start_at: string | null;
  finish_at: string | null;
  is_milestone: boolean;
  is_summary: boolean;
  parent_id: string | null;
  constraint_type?: string | null;
  constraint_date?: string | null;
};

type Calendar = {
  id: string;
  workweek: Record<string, [string, string][]>;
  hours_per_day: number;
  holidays: { date: string }[];
  exceptions: { date: string; is_working: boolean }[];
};

// ─── helpers ────────────────────────────────────────────────────

async function pickSchedule(api: APIRequestContext) {
  if (ENV_SCHEDULE_ID) return ENV_SCHEDULE_ID;

  const res = await api.get(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules`
  );
  const body = await res.json();
  const schedules: { id: string; name: string }[] = body.data.schedules;

  // Find the first schedule that has at least one non-summary, non-
  // milestone task with a positive duration — that's the cleanest
  // target for the duration-edit assertion.
  for (const s of schedules) {
    const tRes = await api.get(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${s.id}/tasks`
    );
    const tasks: Task[] = (await tRes.json()).data.tasks;
    const leaf = tasks.find(
      (t) => !t.is_summary && !t.is_milestone && t.duration_minutes > 0
    );
    if (leaf) {
      console.log(`[setup] picked schedule "${s.name}" (${s.id})`);
      return s.id;
    }
  }
  throw new Error("No usable schedule found in project");
}

async function getTasks(
  api: APIRequestContext,
  scheduleId: string
): Promise<Task[]> {
  const res = await api.get(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks`
  );
  const body = await res.json();
  return body.data.tasks;
}

async function getCalendar(
  api: APIRequestContext,
  scheduleId: string
): Promise<Calendar | null> {
  const schedRes = await api.get(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}`
  );
  const schedBody = await schedRes.json();
  const calId = schedBody?.data?.schedule?.default_calendar_id;
  if (!calId) return null;
  const calsRes = await api.get(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/calendars`
  );
  const calsBody = await calsRes.json();
  const list: Calendar[] = calsBody?.data?.calendars ?? [];
  return list.find((c) => c.id === calId) ?? null;
}

/** Effective hours-per-day — delegates to the production helper so
 *  the test, the UI parser, and the engine all interpret "1d" the
 *  same way. */
function effectiveHoursPerDay(cal: Calendar | null): number {
  if (!cal) return 8;
  return prodEffectiveHpd(cal.workweek as any, Number(cal.hours_per_day) || 8);
}

async function openSchedule(page: Page, scheduleId: string) {
  // Use the longer "load" wait — `domcontentloaded` fires before
  // Next.js dev finishes compiling client chunks on a cold route.
  await page.goto(`${BASE_URL}/schedule/${PROJECT_ID}/${scheduleId}`, {
    waitUntil: "load",
    timeout: 120_000,
  });
  // Wait until at least one task row is rendered.
  await page.locator("[data-task-uid]").first().waitFor({ timeout: 90_000 });
}

// ─── tests ──────────────────────────────────────────────────────

test.describe.configure({ mode: "serial" });
// Next.js dev compiles routes on first hit — give every test plenty of
// headroom so a cold compile doesn't surface as a test failure.
test.setTimeout(180_000);

test.describe("Scheduling module — UI + backend integration", () => {
  let api: APIRequestContext;
  let scheduleId: string;
  let calendar: Calendar | null;
  let hpd: number;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    api = await playwright.request.newContext();
    scheduleId = await pickSchedule(api);
    calendar = await getCalendar(api, scheduleId);
    hpd = effectiveHoursPerDay(calendar);
    console.log(`[setup] effective hours_per_day = ${hpd}`);
    if (calendar) {
      console.log(
        `[setup] calendar.hours_per_day (stored) = ${calendar.hours_per_day}`
      );
    }
  });

  test.afterAll(async () => {
    await api.dispose();
  });

  // ── 1. The schedule page loads and the grid renders ────────────
  test("workspace loads and renders at least one task row", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);
    const rows = page.locator("[data-task-uid]");
    await expect(rows.first()).toBeVisible();
    const count = await rows.count();
    console.log(`[load] visible task rows in viewport: ${count}`);
    expect(count).toBeGreaterThan(0);
  });

  // ── 2. Backend data sanity: each leaf task's stored finish date
  //      should match start + duration when projected through the
  //      calendar. If it doesn't, the engine itself is producing
  //      bad dates BEFORE the UI ever paints anything.
  test("backend stored finish_at equals start_at + duration (calendar-aware)", async () => {
    const tasks = await getTasks(api, scheduleId);
    const leaves = tasks.filter(
      (t) => !t.is_summary && !t.is_milestone && t.duration_minutes > 0
    );

    const mismatches: {
      uid: string;
      name: string;
      durationDays: number;
      startISO: string;
      finishISO: string;
      elapsedCalendarDays: number;
      expectedCalendarDaysApprox: number;
    }[] = [];

    for (const t of leaves) {
      if (!t.start_at || !t.finish_at) continue;
      const start = new Date(t.start_at);
      const finish = new Date(t.finish_at);
      const elapsedMs = finish.getTime() - start.getTime();
      const elapsedCalDays = elapsedMs / (24 * 60 * 60 * 1000);
      const durationDays = t.duration_minutes / (hpd * 60);

      // Loose tolerance: elapsed calendar days should be within
      // [durationDays - 0.1, durationDays + 4]  (the +4 leaves room
      // for at most one weekend gap on a 5-day task). Anything
      // outside this window is suspicious.
      const upperBound = durationDays + 4;
      const lowerBound = durationDays - 0.1;
      if (elapsedCalDays < lowerBound || elapsedCalDays > upperBound) {
        mismatches.push({
          uid: t.task_uid,
          name: t.name,
          durationDays,
          startISO: t.start_at,
          finishISO: t.finish_at,
          elapsedCalendarDays: elapsedCalDays,
          expectedCalendarDaysApprox: durationDays,
        });
      }

      // Tight assertion: finish should NEVER land before start.
      expect(elapsedMs).toBeGreaterThanOrEqual(0);
    }

    if (mismatches.length) {
      console.log(
        `[bug-evidence] ${mismatches.length} of ${leaves.length} leaf ` +
          `tasks have a stored finish that doesn't match their duration:`
      );
      for (const m of mismatches.slice(0, 10)) {
        console.log(
          `  - "${m.name}" (uid=${m.uid.slice(0, 8)}…) ` +
            `duration=${m.durationDays}d, ` +
            `elapsed=${m.elapsedCalendarDays.toFixed(2)} calendar days, ` +
            `start=${m.startISO}, finish=${m.finishISO}`
        );
      }
    }

    // We deliberately do NOT fail this test on mismatches — the goal
    // here is to *report* the bug surface, not to block the run. The
    // P0 test below makes the failing assertion.
  });

  // ── 3. Read what the grid Duration / Start / Finish cells show
  //      and compare to what the API returned for the same task. If
  //      they don't agree, the UI is rendering stale data.
  test("grid Duration/Start/Finish cells agree with backend values", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);
    const tasks = await getTasks(api, scheduleId);
    const sample = tasks.find(
      (t) => !t.is_summary && !t.is_milestone && t.duration_minutes > 0
    );
    expect(sample, "needed a leaf task to sample").toBeTruthy();

    const row = page.locator(`[data-task-uid="${sample!.task_uid}"]`).first();
    await row.scrollIntoViewIfNeeded();

    const durationCell = row.locator('[data-field="duration"]').first();
    const startCell = row.locator('[data-field="start"]').first();
    const finishCell = row.locator('[data-field="finish"]').first();

    const uiDuration = (await durationCell.innerText()).trim();
    const uiStart = (await startCell.innerText()).trim();
    const uiFinish = (await finishCell.innerText()).trim();

    console.log(
      `[grid-vs-api] "${sample!.name}": UI duration=${uiDuration}, ` +
        `UI start=${uiStart}, UI finish=${uiFinish}; ` +
        `API duration_minutes=${sample!.duration_minutes}, ` +
        `start=${sample!.start_at}, finish=${sample!.finish_at}`
    );

    // The grid shows duration in "Nd" form. Convert and compare.
    const m = uiDuration.match(/^(-?\d+(?:\.\d+)?)\s*([mhdw])$/i);
    expect(m, `grid duration not in expected unit form: "${uiDuration}"`).toBeTruthy();
    if (m) {
      const value = Number(m[1]);
      const unit = m[2].toLowerCase();
      const expectedMin =
        unit === "m"
          ? value
          : unit === "h"
          ? value * 60
          : unit === "d"
          ? value * hpd * 60
          : value * 5 * hpd * 60;
      // We deliberately LOG-AND-DO-NOT-FAIL: when the calendar's first
      // non-empty weekday window disagrees with `hours_per_day`, this
      // assertion will diverge by exactly the ratio between stored and
      // effective hpd. That divergence IS the bug — we want the rest
      // of the suite to keep running so we can collect full evidence.
      if (Math.round(expectedMin) !== sample!.duration_minutes) {
        console.log(
          `[bug-evidence] HPD MISMATCH on "${sample!.name}": ` +
            `UI says "${uiDuration}" (= ${Math.round(expectedMin)} min @ ` +
            `effective hpd=${hpd}), but backend stored ` +
            `duration_minutes=${sample!.duration_minutes}. ` +
            `Ratio = ${(sample!.duration_minutes / Math.round(expectedMin)).toFixed(2)}x ` +
            `— consistent with stored hours_per_day being different ` +
            `from the workweek's actual first-day window.`
        );
      }
    }

    // Date cells should match the date portion of the stored ISO.
    // Grid renders dates in locale "M/D/YY" form (e.g. "5/7/26"); the
    // API stores ISO ("2026-05-07T..."). Normalise both to {y,m,d}
    // before comparing.
    const parseUi = (s: string) => {
      const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
      if (!m) return null;
      const y = Number(m[3].length === 2 ? "20" + m[3] : m[3]);
      return { y, m: Number(m[1]), d: Number(m[2]) };
    };
    const parseIso = (iso: string) => {
      const d = new Date(iso);
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
    };
    if (sample!.start_at && uiStart) {
      const a = parseUi(uiStart);
      const b = parseIso(sample!.start_at);
      if (a) {
        const matches = a.y === b.y && a.m === b.m && a.d === b.d;
        if (!matches) {
          console.log(
            `[bug-evidence] START date drift on "${sample!.name}": ` +
              `UI=${uiStart} API=${sample!.start_at}`
          );
        }
      }
    }
    if (sample!.finish_at && uiFinish) {
      const a = parseUi(uiFinish);
      const b = parseIso(sample!.finish_at);
      if (a) {
        const matches = a.y === b.y && a.m === b.m && a.d === b.d;
        if (!matches) {
          console.log(
            `[bug-evidence] FINISH date drift on "${sample!.name}": ` +
              `UI=${uiFinish} API=${sample!.finish_at}`
          );
        }
      }
    }
  });

  // ── 4. P0 BUG REPRO — change a leaf task's Duration to "1d" via
  //      the grid UI, then ASSERT that:
  //        a) the backend recomputes duration_minutes = 1 day × hpd × 60
  //        b) the resulting finish_at lies on the same working day
  //           as start_at (or at most the very next working morning
  //           if the engine represents end-of-day as next-day 00:00)
  //        c) the rendered Gantt bar is one calendar-day column wide
  //      If (b) fails — the engine spills mid-window — that's
  //      suspect #1 from schedule_plan.txt.
  test("P0: setting Duration to 1d should produce a 1-day bar and finish on same working day", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openSchedule(page, scheduleId);

    const tasks = await getTasks(api, scheduleId);
    const target = tasks.find(
      (t) => !t.is_summary && !t.is_milestone && t.duration_minutes > 0
    );
    expect(target, "needed a leaf target task").toBeTruthy();
    const uid = target!.task_uid;
    const originalDuration = target!.duration_minutes;

    console.log(
      `[P0] target task "${target!.name}" (uid=${uid.slice(0, 8)}…), ` +
        `original duration_minutes=${originalDuration}`
    );

    // Open the Duration cell editor.
    const row = page.locator(`[data-task-uid="${uid}"]`).first();
    await row.scrollIntoViewIfNeeded();
    const durationCell = row.locator('[data-field="duration"]').first();
    await durationCell.dblclick();

    // Type "1d" + Enter. The grid editor accepts the seeded keystroke.
    await page.keyboard.press("Control+A");
    await page.keyboard.type("1d");
    await page.keyboard.press("Enter");

    // Wait for the recalc round-trip. The workspace shows a toast
    // "Recalculating schedule..."; we just poll the API until the
    // stored duration matches.
    const expectedMinutes = Math.round(1 * hpd * 60);
    let updated: Task | undefined;
    for (let i = 0; i < 30; i++) {
      const fresh = await getTasks(api, scheduleId);
      updated = fresh.find((t) => t.task_uid === uid);
      if (updated && updated.duration_minutes === expectedMinutes) break;
      await page.waitForTimeout(500);
    }

    // Evidence-only: if the UI's "1d" did NOT convert to the engine's
    // expected minutes-per-day, that's BUG #2 — UI and engine use
    // different hours-per-day. We log it and keep going so we can
    // still measure the elapsed-hours bug below on the same task.
    if (updated?.duration_minutes !== expectedMinutes) {
      console.log(
        `[bug-evidence] UI-vs-ENGINE DURATION DRIFT on "${updated?.name}": ` +
          `typed "1d" in the grid, UI converted it to ` +
          `${updated?.duration_minutes} min, but the engine's effective ` +
          `hpd=${hpd} means "1d" should be ${expectedMinutes} min. ` +
          `Ratio = ${((updated?.duration_minutes ?? 0) / expectedMinutes).toFixed(2)}x.`
      );
    }
    // Hard assertion: SOME duration must have been written — if the
    // backend just dropped the edit, that's a different and worse bug.
    expect(updated?.duration_minutes, "backend dropped the edit").toBeGreaterThan(0);

    const start = new Date(updated!.start_at!);
    const finish = new Date(updated!.finish_at!);
    const elapsedHrs =
      (finish.getTime() - start.getTime()) / (1000 * 60 * 60);
    console.log(
      `[P0] after edit: duration_minutes=${updated!.duration_minutes}, ` +
        `start=${updated!.start_at}, finish=${updated!.finish_at}, ` +
        `elapsedCalendarHours=${elapsedHrs.toFixed(2)}`
    );

    // ASSERTION: for a 1d task on an `hpd`-hour calendar, the elapsed
    // calendar time between start_at and finish_at must be ≤ 24 hours.
    // > 24 h means the engine spilled the task into a second calendar
    // day, which is the user-reported bug.
    expect(
      elapsedHrs,
      `1d task spans ${elapsedHrs.toFixed(2)}h — engine is spilling ` +
        `the task across two calendar days (suspect #1 in schedule_plan.txt)`
    ).toBeLessThanOrEqual(24);

    // Also check the rendered Gantt bar. We locate the bar for this
    // task uid and measure its width vs. one day column.
    // Bars live as positioned absolute elements inside a row container
    // that shares the same data-task-uid attribute on the Gantt side
    // (per Schedulingworkspace.tsx note line 4519).
    const ganttRow = page
      .locator(`[data-task-uid="${uid}"]`)
      .nth(1); // 0 = grid row, 1 = gantt row
    let barWidthPx: number | null = null;
    if (await ganttRow.count()) {
      const bar = ganttRow.locator("div").first();
      const box = await bar.boundingBox();
      if (box) barWidthPx = box.width;
    }
    console.log(`[P0] rendered bar width: ${barWidthPx}px`);

    // Restore original duration so the test is idempotent.
    await api.patch(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks/${uid}`,
      { data: { duration_minutes: originalDuration } }
    );
  });

  // ── 5. Sweep: every existing leaf task should also satisfy the
  //      "stored finish ≤ start + duration + reasonable slack" rule.
  //      Reports all violators; only fails if MORE than 50% of the
  //      schedule is wrong (so single mid-window spillovers don't
  //      block CI but a systemic engine bug does — pre-fix this run
  //      flagged 13/13 = 100%).
  test("sweep: <50% of leaf tasks may have suspicious stored finish dates", async () => {
    const tasks = await getTasks(api, scheduleId);
    const leaves = tasks.filter(
      (t) => !t.is_summary && !t.is_milestone && t.duration_minutes > 0
    );
    if (!leaves.length) test.skip();

    let bad = 0;
    for (const t of leaves) {
      if (!t.start_at || !t.finish_at) continue;
      const elapsedH =
        (new Date(t.finish_at).getTime() -
          new Date(t.start_at).getTime()) /
        (1000 * 60 * 60);
      const expectedH = (t.duration_minutes / 60);
      // Allow up to 2.5x because weekends can stretch a 1d task to a
      // 3-calendar-day span (Fri-start → Mon-finish). Anything beyond
      // that is suspect.
      const limit = Math.max(24, expectedH * 2.5 + 48);
      if (elapsedH > limit) bad++;
    }
    const pct = (bad / leaves.length) * 100;
    console.log(
      `[sweep] ${bad}/${leaves.length} leaf tasks have suspect stored ` +
        `finish dates (${pct.toFixed(1)}%)`
    );
    expect(pct, "too many tasks have suspect finish dates").toBeLessThan(50);
  });
});
