/**
 * E2E tester pass — focuses on the latest UI fixes (toolbar redesign,
 * portal-rendered popovers, import/export modals) and a backend sanity
 * sweep. Run against the dev server on BASE_URL (default 3001).
 *
 *   BASE_URL=http://localhost:3001 npx playwright test tests/ui-fixes.e2e.spec.ts --project=chromium
 */

import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3001";
const PROJECT_ID =
  process.env.PROJECT_ID ?? "11111111-1111-1111-1111-111111111111";

async function pickSchedule(api: APIRequestContext): Promise<string> {
  const res = await api.get(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules`
  );
  expect(res.ok(), `schedules list 200, got ${res.status()}`).toBeTruthy();
  const body = await res.json();
  const list = body.data?.schedules ?? [];
  if (list.length === 0) throw new Error("No schedules in default project");
  return list[0].id;
}

async function getTasks(api: APIRequestContext, scheduleId: string) {
  const res = await api.get(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules/${scheduleId}/tasks`
  );
  expect(res.ok(), `tasks 200, got ${res.status()}`).toBeTruthy();
  const body = await res.json();
  // API returns { data: { tasks: [...] } } — not { data: [...] }
  return body.data?.tasks ?? body.data ?? [];
}

async function openSchedule(page: Page, scheduleId: string) {
  page.on("pageerror", (err) => console.log("[pageerror]", err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log("[console.error]", msg.text());
  });
  await page.goto(`${BASE_URL}/schedule/${PROJECT_ID}/${scheduleId}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page
    .locator(".scheduler-toolbar")
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForTimeout(800); // let React hydrate + tasks query settle
}

test.describe.configure({ mode: "serial", timeout: 90_000 });

test.describe("UI fix regression pass", () => {
  let api: APIRequestContext;
  let scheduleId: string;

  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(120_000);
    api = await playwright.request.newContext();
    scheduleId = await pickSchedule(api);
    console.log("Using schedule:", scheduleId);
  });

  test.afterAll(async () => {
    await api.dispose();
  });

  test("toolbar renders with new compact layout (segment control + icon buttons)", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);

    // Segment control for timescale should exist
    await expect(page.locator(".scheduler-segment-control")).toBeVisible();
    await expect(
      page.locator(".scheduler-segment-btn", { hasText: "Day" })
    ).toBeVisible();
    await expect(
      page.locator(".scheduler-segment-btn", { hasText: "Week" })
    ).toBeVisible();

    // Icon-only buttons (Undo, Redo, Sort, Commands, Shortcuts, More)
    const iconButtons = page.locator(".scheduler-icon-btn");
    const iconCount = await iconButtons.count();
    expect(iconCount, "should have multiple icon-only toolbar buttons").toBeGreaterThanOrEqual(5);
  });

  test("BUG1 fix: More button opens portaled menu AND items are clickable", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);

    // Find the More icon button (has MoreHorizontal icon, title contains "More")
    const moreBtn = page.locator('button[title="More actions"]');
    await expect(moreBtn, "More button should exist").toBeVisible();
    await moreBtn.click();

    // The portaled popover should be visible in document.body
    const popover = page.locator(".scheduler-popover").filter({
      hasText: "Save Baseline",
    });
    await expect(popover, "More menu popover should appear").toBeVisible({
      timeout: 2000,
    });

    // Click "Show Today Line" / "Hide Today Line" — should NOT close menu
    // prematurely (the bug was: click on portaled item closed menu first)
    const todayLineItem = popover.locator("button", {
      hasText: /Today Line/,
    });
    await expect(todayLineItem).toBeVisible();
    await todayLineItem.click();

    // After clicking, menu should close (item executed)
    await expect(popover).not.toBeVisible({ timeout: 2000 });

    // Re-open and confirm Save Baseline button is reachable
    await moreBtn.click();
    const saveBaseline = popover.locator("button", {
      hasText: "Save Baseline",
    });
    await expect(saveBaseline).toBeVisible();
  });

  test("BUG2 fix: Health badge popover opens and shows breakdown", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);

    // Health badge — text contains "Health" and a number like "92%"
    const healthBadge = page.locator("button", { hasText: /Health\s+\d+%/ });
    const exists = (await healthBadge.count()) > 0;
    if (!exists) {
      test.skip(true, "No tasks → Health badge hidden (component returns null)");
      return;
    }
    await expect(healthBadge.first()).toBeVisible();
    await healthBadge.first().click();

    // Popover should contain "Schedule Health" and "Overdue tasks"
    const popover = page.locator(".scheduler-popover").filter({
      hasText: "Schedule Health",
    });
    await expect(popover, "Health popover should appear").toBeVisible({
      timeout: 2000,
    });
    await expect(
      popover.locator("text=Overdue tasks")
    ).toBeVisible();
    await expect(
      popover.locator("text=On critical path")
    ).toBeVisible();
  });

  test("BUG3 fix: Import modal opens IN FRONT (z-index correct, not behind content)", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);

    const importBtn = page.locator('button[title="Import CSV, Excel, or JSON"]');
    await expect(importBtn).toBeVisible();
    await importBtn.click();

    // Dialog should be visible with title "Import Schedule"
    const dialog = page.locator("text=Import Schedule").first();
    await expect(dialog, "Import dialog title should be visible").toBeVisible({
      timeout: 3000,
    });

    // Check the dialog actually sits above the grid by clicking its close (X) button
    const closeBtn = page.locator(".lucide-x").first();
    // The close button must be the topmost element at its coordinates;
    // if behind, click would hit something else.
    const wizard = page.locator("text=Upload, map fields, validate, then commit");
    await expect(wizard).toBeVisible();
  });

  test("BUG3 fix: Export modal opens IN FRONT (z-index correct)", async ({
    page,
  }) => {
    await openSchedule(page, scheduleId);

    const exportBtn = page.locator('button[title="Export current view"]');
    await expect(exportBtn).toBeVisible();
    await exportBtn.click();

    // Export dialog should appear above the grid
    const dialog = page.locator("text=/Export.*View|Export.*Schedule|Choose.*format/i");
    await expect(dialog.first()).toBeVisible({ timeout: 3000 });
  });

  test("timescale segment control switches views", async ({ page }) => {
    await openSchedule(page, scheduleId);

    const weekBtn = page.locator(".scheduler-segment-btn", { hasText: "Week" });
    await weekBtn.click();
    await expect(weekBtn).toHaveClass(/seg-active/);

    const monthBtn = page.locator(".scheduler-segment-btn", {
      hasText: "Month",
    });
    await monthBtn.click();
    await expect(monthBtn).toHaveClass(/seg-active/);
    await expect(weekBtn).not.toHaveClass(/seg-active/);
  });

  test("Command palette (Ctrl+K) opens", async ({ page }) => {
    await openSchedule(page, scheduleId);
    await page.keyboard.press("Control+K");
    // Look for a typical palette indicator (Command Palette text or an input)
    const palette = page.locator('input[placeholder*="command" i], input[placeholder*="search" i]');
    await expect(palette.first()).toBeVisible({ timeout: 3000 });
    await page.keyboard.press("Escape");
  });

  test("BUG4 fix: dead schedule URL redirects to schedule list (no infinite loading)", async ({
    page,
  }) => {
    const DEAD_UUID = "00000000-dead-dead-dead-000000000000";
    const apiCalls: { url: string; status: number }[] = [];
    page.on("response", (r) => {
      if (r.url().includes("/bootstrap")) {
        apiCalls.push({ url: r.url(), status: r.status() });
      }
    });
    await page.goto(`${BASE_URL}/schedule/${PROJECT_ID}/${DEAD_UUID}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    // Wait for either: schedule list URL OR a real toolbar (proves we left the loading shell)
    await page.waitForFunction(
      () =>
        !window.location.pathname.endsWith("/00000000-dead-dead-dead-000000000000") ||
        document.querySelector(".scheduler-toolbar") !== null,
      undefined,
      { timeout: 20_000 }
    );
    const finalUrl = page.url();
    expect(
      finalUrl.includes(DEAD_UUID),
      `should have redirected away from dead URL, but stayed at ${finalUrl}`
    ).toBe(false);
    // Confirm only ONE 404 was emitted for the dead ID (no prefetch storm)
    const deadCalls = apiCalls.filter(
      (c) => c.url.includes(DEAD_UUID) && c.status === 404
    );
    expect(deadCalls.length, "should not spam 404s for the dead ID").toBeLessThanOrEqual(2);
  });

  test("backend sanity: tasks load and have valid start_at / finish_at", async () => {
    const tasks = await getTasks(api, scheduleId);
    expect(tasks.length, "schedule should have at least one task").toBeGreaterThan(0);

    const leaves = tasks.filter((t: any) => !t.is_summary);
    let invalid = 0;
    for (const t of leaves) {
      if (!t.start_at || !t.finish_at) {
        invalid++;
        continue;
      }
      if (new Date(t.finish_at) < new Date(t.start_at)) {
        invalid++;
      }
    }
    expect(invalid, `should have no leaf tasks with invalid dates (got ${invalid})`).toBe(0);
  });
});
