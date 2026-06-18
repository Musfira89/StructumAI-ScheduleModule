/**
 * Post-merge UI smoke test (read-only) — verifies the auth-merged branch renders
 * the user's existing data locally:
 *   1. Home (/) → redirects into the schedules list and shows ≥1 schedule card.
 *   2. A schedule workspace → the grid renders existing task rows.
 *
 * Read-only (no create/delete/recalc) so it stays fast against cold Neon.
 *
 * Run:
 *   BASE_URL=http://localhost:3010 npx playwright test tests/smoke-merge.e2e.spec.ts --project=chromium --reporter=list
 */

import { test, expect, type APIRequestContext } from "@playwright/test";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3010";
const PROJECT_ID = process.env.PROJECT_ID ?? "11111111-1111-1111-1111-111111111111";

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("Post-merge smoke (read-only)", () => {
  let api: APIRequestContext;
  let firstScheduleId = "";

  test.beforeAll(async ({ playwright }) => {
    api = await playwright.request.newContext();
  });

  test.afterAll(async () => {
    await api.dispose();
  });

  test("backend: projects + schedules return existing data", async () => {
    test.setTimeout(120_000);
    const pr = await api.get(`${BASE_URL}/api/v1/projects`);
    expect(pr.ok(), `projects ${pr.status()}`).toBeTruthy();
    const projects = (await pr.json()).data ?? [];
    expect(projects.length, "at least one project").toBeGreaterThan(0);

    const sr = await api.get(`${BASE_URL}/api/v1/projects/${PROJECT_ID}/schedules`);
    expect(sr.ok(), `schedules ${sr.status()}`).toBeTruthy();
    const schedules = (await sr.json()).data?.schedules ?? [];
    expect(schedules.length, "at least one schedule").toBeGreaterThan(0);
    firstScheduleId = schedules[0].id;
    console.log(`[smoke] ${projects.length} project(s), ${schedules.length} schedule(s); first=${firstScheduleId}`);
  });

  test("home page shows the project picker with the default project", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    // Home is now a project picker (no auto-redirect): shows a Projects heading
    // and an "Open Schedules" action per project card.
    await expect(
      page.getByRole("heading", { name: "Projects" }),
      "Projects heading should render"
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByText("Open Schedules").first(),
      "at least one project card should render"
    ).toBeVisible({ timeout: 30_000 });
    // Clicking through opens that project's schedules list.
    await page.getByText("Open Schedules").first().click();
    await page.waitForURL("**/schedule/**", { timeout: 60_000 });
    console.log("[smoke] home picker → project → schedules list");
  });

  test("workspace renders existing task rows", async ({ page }) => {
    test.setTimeout(150_000);
    expect(firstScheduleId, "first schedule id from earlier test").not.toBe("");
    await page.goto(`${BASE_URL}/schedule/${PROJECT_ID}/${firstScheduleId}`, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    // Grid/Gantt toolbar appears once the workspace mounts.
    await page.waitForSelector(".scheduler-floating-hbar, .scheduler-toolbar", {
      state: "visible",
      timeout: 120_000,
    });
    // Confirm task rows rendered: the grid renders rows with a known row class
    // OR at least the task-name cells. Fall back to any grid row.
    const rowCount = await page
      .locator('[data-gantt-bar="true"], .scheduler-grid-row, [role="row"]')
      .count();
    expect(rowCount, "workspace should render at least one task/grid row").toBeGreaterThan(0);
    console.log(`[smoke] workspace rendered ${rowCount} row/bar element(s)`);
  });
});
