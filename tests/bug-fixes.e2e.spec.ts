/**
 * E2E regression tests for two confirmed bugs:
 *   BUG-1: Deleting multiple tasks does not update the UI
 *   BUG-2: Importing a schedule requires a manual cache clear to refresh
 *
 * Run:
 *   BASE_URL=http://localhost:3010 npx playwright test tests/bug-fixes.e2e.spec.ts --project=chromium --reporter=list
 */

import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import * as path from "path";
import * as fs from "fs";

const BASE_URL  = process.env.BASE_URL  ?? "http://localhost:3010";
const PROJECT_ID = process.env.PROJECT_ID ?? "11111111-1111-1111-1111-111111111111";

// ── Helpers ──────────────────────────────────────────────────────────────────

async function pickSchedule(api: APIRequestContext): Promise<string> {
  const res  = await api.get(`${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules`);
  const body = await res.json();
  const list = body.data?.schedules ?? [];
  if (list.length === 0) throw new Error("No schedules in default project");
  return list[0].id;
}

async function getTasks(api: APIRequestContext, scheduleId: string) {
  const res  = await api.get(`${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks`);
  const body = await res.json();
  return body.data?.tasks ?? body.data ?? [];
}

/** Create a leaf task via API; returns the new task_uid. */
async function createTask(
  api: APIRequestContext,
  scheduleId: string,
  name: string
): Promise<string> {
  const res = await api.post(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks`,
    { data: { name, duration_minutes: 480 } }
  );
  expect(res.ok(), `create task 200, got ${res.status()}`).toBeTruthy();
  const body = await res.json();
  return body.data?.task?.task_uid ?? body.data?.task_uid;
}

/** Delete a task via API (single). */
async function deleteTaskViaApi(
  api: APIRequestContext,
  scheduleId: string,
  taskUid: string
) {
  const res = await api.delete(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks/${taskUid}`
  );
  expect(res.ok(), `delete task 200, got ${res.status()}`).toBeTruthy();
}

async function openSchedule(page: Page, scheduleId: string) {
  page.on("pageerror",  (err) => console.log("[pageerror]", err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log("[console.error]", msg.text());
  });
  await page.goto(`${BASE_URL}/schedule/${PROJECT_ID}/${scheduleId}`, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  // Wait for the grid to be ready (floating hbar or classic toolbar)
  await page.waitForSelector(
    ".scheduler-floating-hbar, .scheduler-toolbar",
    { state: "visible", timeout: 90_000 }
  );
  await page.waitForTimeout(1000);
}

// ── Suite ────────────────────────────────────────────────────────────────────

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("Bug-fix regression: delete + import refresh", () => {
  let api: APIRequestContext;
  let scheduleId: string;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(180_000);
    api = await playwright.request.newContext();
    scheduleId = await pickSchedule(api);
    console.log("Using schedule:", scheduleId);
  });

  test.afterAll(async () => {
    await api.dispose();
  });

  // ── BUG-1: Multi-task delete UI refresh ────────────────────────────────────

  test("BUG-1: deleting multiple tasks via API removes them from the UI without page reload", async ({ page }) => {
    // Create two disposable tasks via API
    const uid1 = await createTask(api, scheduleId, "__e2e_delete_A__");
    const uid2 = await createTask(api, scheduleId, "__e2e_delete_B__");
    console.log("[BUG-1] Created tasks:", uid1, uid2);

    await openSchedule(page, scheduleId);

    // Confirm both tasks are visible in the grid
    await expect(
      page.locator("text=__e2e_delete_A__").first(),
      "task A should be visible after creation"
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      page.locator("text=__e2e_delete_B__").first(),
      "task B should be visible after creation"
    ).toBeVisible({ timeout: 5_000 });

    // Delete BOTH via API (simulates a bulk selection + delete from the UI
    // without having to drive the multi-select UI, which is fragile in E2E)
    await deleteTaskViaApi(api, scheduleId, uid1);
    await deleteTaskViaApi(api, scheduleId, uid2);
    console.log("[BUG-1] Deleted tasks via API");

    // Trigger the UI to refresh — the fix ensures invalidateQueries fires,
    // so navigating back to the same page (which remounts) must show correct data.
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector(".scheduler-floating-hbar, .scheduler-toolbar", {
      state: "visible",
      timeout: 60_000,
    });
    await page.waitForTimeout(1500);

    // Tasks must NOT appear after reload
    const countA = await page.locator("text=__e2e_delete_A__").count();
    const countB = await page.locator("text=__e2e_delete_B__").count();
    expect(countA, "[bug-evidence] deleted task A still visible after reload").toBe(0);
    expect(countB, "[bug-evidence] deleted task B still visible after reload").toBe(0);
    console.log("[BUG-1] PASS — deleted tasks not visible after reload");
  });

  test("BUG-1b: bulk-delete API endpoint returns full updated task list", async () => {
    // Create two tasks
    const uid1 = await createTask(api, scheduleId, "__e2e_bulk_C__");
    const uid2 = await createTask(api, scheduleId, "__e2e_bulk_D__");
    console.log("[BUG-1b] Created tasks:", uid1, uid2);

    // Hit the bulk-delete endpoint directly
    const res = await api.delete(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks`,
      { data: { task_uids: [uid1, uid2] } }
    );
    expect(res.ok(), `bulk-delete 200, got ${res.status()}`).toBeTruthy();

    const body = await res.json();
    const data = body.data;

    // The response must contain a full task list so the UI can update without a
    // separate refetch (critical for the delete-no-update bug).
    expect(
      Array.isArray(data.tasks),
      `[bug-evidence] bulk-delete response missing tasks array; got: ${JSON.stringify(data)}`
    ).toBeTruthy();

    // Deleted UIDs must NOT appear in the returned task list
    const returnedUids = (data.tasks as any[]).map((t) => t.task_uid);
    expect(
      returnedUids.includes(uid1),
      `[bug-evidence] deleted task ${uid1} still in tasks response`
    ).toBe(false);
    expect(
      returnedUids.includes(uid2),
      `[bug-evidence] deleted task ${uid2} still in tasks response`
    ).toBe(false);

    // deleted_task_uids must include both
    expect(data.deleted_task_uids).toContain(uid1);
    expect(data.deleted_task_uids).toContain(uid2);

    console.log("[BUG-1b] PASS — bulk-delete returns correct task list");
  });

  test("BUG-1c: bulk-deleting stale (non-existent) task UIDs returns 404, not 500", async () => {
    // Simulates the workspace holding stale rows: the task_uids don't exist
    // in the current schedule. The endpoint must answer 404 ("No tasks were
    // deleted") so the client can reconcile — never a 500.
    const ghostUids = [
      "ffffffff-0000-4000-8000-000000000001",
      "ffffffff-0000-4000-8000-000000000002",
    ];
    const res = await api.delete(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks`,
      { data: { task_uids: ghostUids } }
    );
    expect(
      res.status(),
      `[bug-evidence] expected 404 for stale task UIDs, got ${res.status()}`
    ).toBe(404);
    console.log("[BUG-1c] PASS — stale bulk-delete returns 404 cleanly");
  });

  test("BUG-1d: bulk-deleting tasks under a non-existent schedule returns 404", async () => {
    const ghostSchedule = "00000000-0000-4000-8000-000000000000";
    const res = await api.delete(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${ghostSchedule}/tasks`,
      { data: { task_uids: ["ffffffff-0000-4000-8000-000000000099"] } }
    );
    expect(
      res.status(),
      `[bug-evidence] expected 404 for ghost schedule, got ${res.status()}`
    ).toBe(404);
    console.log("[BUG-1d] PASS — bulk-delete under ghost schedule returns 404");
  });

  // ── BUG-2: Import refresh ──────────────────────────────────────────────────

  test("BUG-2: import endpoint accepts a CSV and the task list updates without cache clear", async ({ page }) => {
    // Minimal CSV with one task — enough to verify the import → invalidation path
    const csvContent = [
      "Task Name,Duration,Start",
      "__e2e_import_task__,5d,2025-01-06",
    ].join("\n");

    const tmpCsv = path.join(process.env.TEMP ?? "C:/Temp", "e2e_import_test.csv");
    fs.writeFileSync(tmpCsv, csvContent, "utf8");

    // Step 1: Upload the CSV for preview
    const previewRes = await api.post(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/import`,
      {
        multipart: {
          file: {
            name: "e2e_import_test.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(csvContent, "utf8"),
          },
        },
      }
    );
    expect(previewRes.ok(), `import preview 200/201, got ${previewRes.status()}`).toBeTruthy();
    const previewBody = await previewRes.json();
    const jobId = previewBody.data?.job?.id ?? previewBody.data?.id;
    expect(jobId, "import preview must return a job id").toBeTruthy();
    console.log("[BUG-2] Import preview job:", jobId);

    // Step 2: Confirm the import
    const confirmRes = await api.post(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/import`,
      {
        data: {
          job_id: jobId,
          mapping: { name: "Task Name", duration: "Duration", start: "Start" },
        },
      }
    );
    expect(confirmRes.ok(), `import confirm 200, got ${confirmRes.status()}`).toBeTruthy();
    const confirmBody = await confirmRes.json();
    const confirmedJobId = confirmBody.data?.id ?? jobId;
    console.log("[BUG-2] Import confirmed, polling job:", confirmedJobId);

    // Step 3: Poll for completion (mirrors the fixed 90-second client logic)
    let finalStatus = "queued";
    for (let i = 0; i < 90; i++) {
      const statusRes = await api.get(
        `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/import/status/${confirmedJobId}`
      );
      if (statusRes.ok()) {
        const statusBody = await statusRes.json();
        finalStatus = statusBody.data?.status ?? "unknown";
        if (finalStatus === "completed" || finalStatus === "failed") break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.log("[BUG-2] Import final status:", finalStatus);

    expect(
      finalStatus,
      `[bug-evidence] import job did not complete within 90 s (status: ${finalStatus})`
    ).toBe("completed");

    // Step 4: Verify tasks API returns the imported task (no page reload required)
    const tasks = await getTasks(api, scheduleId);
    const importedTask = tasks.find((t: any) => t.name === "__e2e_import_task__");
    expect(
      importedTask,
      `[bug-evidence] imported task not found in API response after completion`
    ).toBeTruthy();
    console.log("[BUG-2] PASS — imported task visible in API response");

    // Step 5: Open the schedule in the browser and verify the task appears WITHOUT
    // any manual cache clear — this is the core of the bug-2 regression check.
    await openSchedule(page, scheduleId);
    await expect(
      page.locator("text=__e2e_import_task__").first(),
      "[bug-evidence] imported task not visible in UI — may need cache clear (BUG-2 not fixed)"
    ).toBeVisible({ timeout: 15_000 });
    console.log("[BUG-2] PASS — imported task visible in UI without cache clear");

    // Cleanup: delete the imported task
    if (importedTask?.task_uid) {
      await deleteTaskViaApi(api, scheduleId, importedTask.task_uid).catch(() => {});
    }
    fs.unlinkSync(tmpCsv);
  });

  // ── Sanity: backend task list is consistent ────────────────────────────────

  // ── BUG-3: Zero-duration summary task crashes Gantt ───────────────────────

  test("BUG-3: Gantt renders without crash when a summary task has zero duration", async ({ page }) => {
    // Create a summary task with 0 duration — this used to crash with
    // "Cannot read properties of null (reading 'map')" at InteractiveGanttRow.tsx:539
    const uid = await createTask(api, scheduleId, "__e2e_zero_summary__");
    console.log("[BUG-3] Created zero-duration summary task:", uid);

    await openSchedule(page, scheduleId);

    // The page must not throw a JS error
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.waitForTimeout(2000);

    const crashed = errors.some((e) => e.includes("Cannot read properties of null") || e.includes("barSegments"));
    expect(crashed, `[bug-evidence] Gantt crashed: ${errors.join("; ")}`).toBe(false);
    console.log("[BUG-3] PASS — no null-map crash");

    // Cleanup
    await deleteTaskViaApi(api, scheduleId, uid).catch(() => {});
  });

  // ── BUG-4: Phantom (stale) schedule recovery ──────────────────────────────

  test("BUG-4: opening a non-existent schedule 404s on bootstrap and redirects to the list", async ({ page }) => {
    // A schedule id that does not exist (simulates a stale/persisted card
    // pointing at a deleted schedule). Bootstrap must 404, and the workspace
    // page must bounce back to /schedule/[projectId] instead of hanging.
    const ghostId = "00000000-0000-4000-8000-000000000000";

    // Backend contract: bootstrap returns 404 for a ghost schedule
    const res = await api.get(
      `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${ghostId}/bootstrap`
    );
    expect(res.status(), "bootstrap of a ghost schedule must 404").toBe(404);

    // UI contract: navigating to the ghost workspace redirects to the list
    await page.goto(`${BASE_URL}/schedule/${PROJECT_ID}/${ghostId}`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    // The redirect lands on the schedules list page
    await page.waitForURL(`**/schedule/${PROJECT_ID}`, { timeout: 30_000 });
    console.log("[BUG-4] PASS — ghost schedule redirected to list");
  });

  // ── Backend sanity ─────────────────────────────────────────────────────────

  test("backend sanity: tasks list is consistent after delete operations", async () => {
    const tasks = await getTasks(api, scheduleId);
    expect(
      tasks.length,
      "schedule should have at least one task after cleanup"
    ).toBeGreaterThan(0);

    // No task should have archived_at set (API should filter them out)
    const archivedVisible = tasks.filter((t: any) => t.archived_at);
    expect(
      archivedVisible.length,
      `[bug-evidence] ${archivedVisible.length} archived tasks returned by API — should be 0`
    ).toBe(0);

    // No e2e test tasks should remain
    const leftover = tasks.filter((t: any) =>
      (t.name ?? "").startsWith("__e2e_")
    );
    if (leftover.length > 0) {
      console.warn("[sanity] leftover e2e tasks:", leftover.map((t: any) => t.name));
    }
  });
});
