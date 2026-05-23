import { promises as fs } from "node:fs";
import path from "node:path";
import { v4 as uuidv4 } from "uuid";
import type {
  Calendar,
  Dependency,
  ProjectRecord,
  SavedView,
  Schedule,
  ScheduleBaseline,
  ScheduleBaselineTask,
  ScheduleTemplate,
  Task,
  WorkWeek,
} from "@/types";
import type { ImportJob } from "@/services/repositories/import-jobs.repository";

export interface SchedulerData {
  projects: ProjectRecord[];
  schedules: Schedule[];
  tasks: Task[];
  dependencies: Dependency[];
  calendars: Calendar[];
  savedViews: SavedView[];
  baselines: ScheduleBaseline[];
  baselineTasks: ScheduleBaselineTask[];
  importJobs: ImportJob[];
  templates: ScheduleTemplate[];
}

export const DEFAULT_TENANT_ID =
  process.env.DEV_TENANT_ID?.trim() || "11111111-1111-1111-1111-111111111111";
export const DEFAULT_PROJECT_ID = "11111111-1111-1111-1111-111111111111";
export const DEFAULT_SCHEDULE_ID = "78c7a170-c390-452b-a675-404c781083b6";
export const STORAGE_DIR = path.join(process.cwd(), "db", "data");
export const STORAGE_FILE = path.join(STORAGE_DIR, "scheduler.json");

let writeQueue = Promise.resolve();
let memoryCache: SchedulerData | null = null;
let memoryCacheMtimeMs = 0;

export async function readData(): Promise<SchedulerData> {
  await ensureDataFile();

  try {
    const stat = await fs.stat(STORAGE_FILE);
    if (memoryCache && stat.mtimeMs === memoryCacheMtimeMs) {
      return memoryCache;
    }
    memoryCacheMtimeMs = stat.mtimeMs;
  } catch {
    memoryCache = null;
    memoryCacheMtimeMs = 0;
  }

  const raw = await fs.readFile(STORAGE_FILE, "utf8");

  // Empty file → seed once. (Truly empty, not corrupt.)
  if (!raw.trim()) {
    const seeded = createSeedData();
    await writeRaw(seeded);
    return seeded;
  }

  let obj: any;
  try {
    obj = JSON.parse(raw);
  } catch (err) {
    // The file is corrupt. Do NOT silently overwrite user data with the
    // seed — that's how schedules disappear under the user's feet. Stash
    // the bad copy as a `.corrupt-<timestamp>.json` sibling and re-seed
    // so the API stays usable, but recovery is possible.
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = path.join(STORAGE_DIR, `scheduler.corrupt-${stamp}.json`);
    try {
      await fs.writeFile(backup, raw, "utf8");
      console.error(
        `[hooks/readData] Corrupt data file. Backup written to ${backup}.`,
        err
      );
    } catch (backupErr) {
      console.error("[hooks/readData] Failed to write corruption backup", backupErr);
    }
    const seeded = createSeedData();
    await writeRaw(seeded);
    return seeded;
  }

  // Existing file but missing the tasks array entirely → treat the same
  // way as corrupt. Anything else (empty arrays, missing optional arrays)
  // is fine and we patch in defaults below.
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.tasks)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = path.join(STORAGE_DIR, `scheduler.invalid-${stamp}.json`);
    try {
      await fs.writeFile(backup, raw, "utf8");
      console.error(
        `[hooks/readData] Data file missing required "tasks" array. Backup at ${backup}.`
      );
    } catch (backupErr) {
      console.error("[hooks/readData] Failed to write invalid-shape backup", backupErr);
    }
    const seeded = createSeedData();
    await writeRaw(seeded);
    return seeded;
  }

  const parsed = obj as SchedulerData;
  // Ensure all optional arrays exist (backwards compat — these are safe
  // defaults, no user data is being discarded).
  parsed.projects = parsed.projects ?? [];
  parsed.schedules = parsed.schedules ?? [];
  parsed.dependencies = parsed.dependencies ?? [];
  parsed.calendars = parsed.calendars ?? [];
  parsed.savedViews = parsed.savedViews ?? [];
  parsed.baselines = parsed.baselines ?? [];
  parsed.baselineTasks = parsed.baselineTasks ?? [];
  parsed.importJobs = parsed.importJobs ?? [];
  parsed.templates = parsed.templates ?? [];

  const normalized = normalizeTenantIds(parsed);
  if (normalized !== parsed) {
    await writeRaw(normalized);
  }
  memoryCache = normalized;
  return normalized;
}

export async function writeData(data: SchedulerData): Promise<void> {
  await ensureDataFile();
  await writeRaw(data);
}

export async function mutateData<T>(
  mutator: (data: SchedulerData) => Promise<T> | T
): Promise<T> {
  const next = writeQueue.then(async () => {
    const data = await readData();
    const result = await mutator(data);
    await writeRaw(data);
    return result;
  });
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function getProjectById(projectId: string): Promise<ProjectRecord | null> {
  const data = await readData();
  return data.projects.find((project) => project.id === projectId && !project.archived_at) ?? null;
}

export function nowIso() {
  return new Date().toISOString();
}

export function defaultWorkweek(): WorkWeek {
  // BUG FIX: previously this was [["08:00","17:00"]] = 9 hours of
  // window per day, but the default hours_per_day was 8. That mismatch
  // meant "1d" (480 min) couldn't fit cleanly inside a 540-min window,
  // so any task with a predecessor would spill into the next calendar
  // day. Standard MS-Project pattern is two windows with a lunch break,
  // totalling exactly 8 hours — matching hours_per_day=8 so "1d" =
  // exactly one calendar working day.
  return {
    mon: [["08:00", "12:00"], ["13:00", "17:00"]],
    tue: [["08:00", "12:00"], ["13:00", "17:00"]],
    wed: [["08:00", "12:00"], ["13:00", "17:00"]],
    thu: [["08:00", "12:00"], ["13:00", "17:00"]],
    fri: [["08:00", "12:00"], ["13:00", "17:00"]],
    sat: [],
    sun: [],
  };
}

async function ensureDataFile() {
  await fs.mkdir(STORAGE_DIR, { recursive: true });
  try {
    await fs.access(STORAGE_FILE);
  } catch {
    await writeRaw(createSeedData());
  }
}

async function writeRaw(data: SchedulerData) {
  const payload = JSON.stringify(data);
  await fs.writeFile(STORAGE_FILE, payload, "utf8");
  try {
    const stat = await fs.stat(STORAGE_FILE);
    memoryCacheMtimeMs = stat.mtimeMs;
  } catch {
    memoryCacheMtimeMs = Date.now();
  }
  memoryCache = data;
}

function normalizeTenantIds(data: SchedulerData): SchedulerData {
  if (!DEFAULT_TENANT_ID) {
    return data;
  }

  let changed = false;

  const normalizeArray = <T>(items: T[]): T[] =>
    items.map((item) => {
      if (
        item &&
        typeof item === "object" &&
        "tenant_id" in (item as Record<string, unknown>) &&
        (item as { tenant_id?: string }).tenant_id !== DEFAULT_TENANT_ID
      ) {
        changed = true;
        return { ...(item as object), tenant_id: DEFAULT_TENANT_ID } as T;
      }
      return item;
    });

  const normalized: SchedulerData = {
    ...data,
    projects: normalizeArray(data.projects),
    schedules: normalizeArray(data.schedules),
    tasks: normalizeArray(data.tasks),
    dependencies: normalizeArray(data.dependencies),
    calendars: normalizeArray(data.calendars),
    savedViews: normalizeArray(data.savedViews),
    baselines: normalizeArray(data.baselines),
    baselineTasks: normalizeArray(data.baselineTasks),
    importJobs: normalizeArray(data.importJobs),
  };

  return changed ? normalized : data;
}

function createSeedData(): SchedulerData {
  const timestamp = nowIso();
  const project: ProjectRecord = {
    id: DEFAULT_PROJECT_ID,
    tenant_id: DEFAULT_TENANT_ID,
    name: "Downtown Office Tower",
    code: "DTO-01",
    description: "Construction scheduling workspace for the downtown office tower.",
    created_at: timestamp,
    updated_at: timestamp,
    archived_at: null,
  };

  const calendarId = uuidv4();
  const schedule: Schedule = {
    id: DEFAULT_SCHEDULE_ID,
    tenant_id: DEFAULT_TENANT_ID,
    project_id: DEFAULT_PROJECT_ID,
    name: "Primary Planning Schedule",
    project_start_date: "2026-04-20T08:00:00.000Z",
    timezone: "UTC",
    default_calendar_id: calendarId,
    critical_threshold: 0,
    view_state: { hidden_builtin_views: [] },
    archived_at: null,
    created_at: timestamp,
    updated_at: timestamp,
  };

  const calendar: Calendar = {
    id: calendarId,
    tenant_id: DEFAULT_TENANT_ID,
    project_id: DEFAULT_PROJECT_ID,
    name: "Standard",
    is_default: true,
    workweek: defaultWorkweek(),
    holidays: [
      { date: "2026-05-25", label: "Memorial Day" },
      { date: "2026-07-03", label: "Independence Day Observed" },
    ],
    exceptions: [],
    hours_per_day: 8,
    timezone: "UTC",
    allow_weekend_work: false,
    archived_at: null,
    created_at: timestamp,
    updated_at: timestamp,
  };

  const tasks: Task[] = [];
  const dependencies: Dependency[] = [];
  let displayId = 1;
  let sortOrder = 1;

  const makeTask = (input: {
    name: string;
    parent_id: string | null;
    outline_level: number;
    duration_days?: number;
    is_milestone?: boolean;
    area?: string | null;
    trade?: string | null;
    zone?: string | null;
    building?: string | null;
    level_floor?: string | null;
    work_package?: string | null;
    responsible_company?: string | null;
    is_long_lead?: boolean;
    is_permit_inspection?: boolean;
  }) => {
    const taskUid = uuidv4();
    const durationMinutes = input.is_milestone ? 0 : Math.round((input.duration_days ?? 1) * 8 * 60);
    const task: Task = {
      task_uid: taskUid,
      schedule_id: schedule.id,
      tenant_id: DEFAULT_TENANT_ID,
      project_id: DEFAULT_PROJECT_ID,
      display_id: displayId++,
      wbs: null,
      parent_id: input.parent_id,
      outline_level: input.outline_level,
      sort_order: sortOrder++,
      name: input.name,
      duration_minutes: durationMinutes,
      start_at: null,
      finish_at: null,
      is_milestone: Boolean(input.is_milestone),
      is_summary: false,
      calendar_id: null,
      constraint_type: "ASAP",
      constraint_date: null,
      deadline: null,
      percent_complete: 0,
      actual_start: null,
      actual_finish: null,
      remaining_minutes: durationMinutes,
      is_critical: false,
      total_float_min: null,
      free_float_min: null,
      early_start: null,
      early_finish: null,
      late_start: null,
      late_finish: null,
      notes: null,
      custom_fields: {},
      area: input.area ?? null,
      trade: input.trade ?? null,
      zone: input.zone ?? null,
      building: input.building ?? "Tower A",
      level_floor: input.level_floor ?? null,
      work_package: input.work_package ?? null,
      responsible_company: input.responsible_company ?? null,
      is_long_lead: Boolean(input.is_long_lead),
      is_permit_inspection: Boolean(input.is_permit_inspection),
      weekend_work_override: false,
      sat_work_override: false,
      sun_work_override: false,
      archived_at: null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    tasks.push(task);
    return task;
  };

  const link = (
    predecessor: Task,
    successor: Task,
    link_type: Dependency["link_type"] = "FS",
    lag_value = 0,
    lag_unit: Dependency["lag_unit"] = "d"
  ) => {
    dependencies.push({
      id: uuidv4(),
      schedule_id: schedule.id,
      tenant_id: DEFAULT_TENANT_ID,
      project_id: DEFAULT_PROJECT_ID,
      predecessor_task_uid: predecessor.task_uid,
      successor_task_uid: successor.task_uid,
      link_type,
      lag_value,
      lag_unit,
      is_driving: false,
      created_at: timestamp,
      updated_at: timestamp,
    });
  };

  // ── Create tasks in DISPLAY ORDER: parent immediately followed by children ──
  // This ensures sort_order matches the visual hierarchy users expect.

  // 1. Pre-Construction
  const preconSummary = makeTask({ name: "Pre-Construction", parent_id: null, outline_level: 0, area: "Pre-Construction" });
  const preconTasks = [
    makeTask({ name: "Design Approval", parent_id: preconSummary.task_uid, outline_level: 1, duration_days: 10, area: "Pre-Construction", trade: "Architecture", responsible_company: "Studio North" }),
    makeTask({ name: "Permits", parent_id: preconSummary.task_uid, outline_level: 1, duration_days: 8, area: "Pre-Construction", trade: "Permitting", responsible_company: "City Liaison", is_permit_inspection: true }),
    makeTask({ name: "Site Survey", parent_id: preconSummary.task_uid, outline_level: 1, duration_days: 2, area: "Pre-Construction", trade: "Survey", responsible_company: "Topo Works" }),
    makeTask({ name: "Mobilization", parent_id: preconSummary.task_uid, outline_level: 1, duration_days: 2, area: "Pre-Construction", trade: "General", responsible_company: "Prime GC" }),
    makeTask({ name: "Signed and sealed drawings", parent_id: preconSummary.task_uid, outline_level: 1, duration_days: 2, area: "Pre-Construction", trade: "Architecture", responsible_company: "Studio North", is_long_lead: true }),
    makeTask({ name: "Design Complete", parent_id: preconSummary.task_uid, outline_level: 1, is_milestone: true, area: "Pre-Construction", trade: "Milestone", responsible_company: "Prime GC" }),
  ];

  // 2. Site Work
  const siteSummary = makeTask({ name: "Site Work", parent_id: null, outline_level: 0, area: "Site Work" });
  const siteTasks = [
    makeTask({ name: "Clearing", parent_id: siteSummary.task_uid, outline_level: 1, duration_days: 2, area: "Site Work", trade: "Earthwork", responsible_company: "Groundline" }),
    makeTask({ name: "Excavation", parent_id: siteSummary.task_uid, outline_level: 1, duration_days: 5, area: "Site Work", trade: "Earthwork", responsible_company: "Groundline" }),
    makeTask({ name: "Utilities", parent_id: siteSummary.task_uid, outline_level: 1, duration_days: 4, area: "Site Work", trade: "Utilities", responsible_company: "UtilityCo" }),
    makeTask({ name: "Temporary Services", parent_id: siteSummary.task_uid, outline_level: 1, duration_days: 2, area: "Site Work", trade: "Utilities", responsible_company: "UtilityCo" }),
  ];

  // 3. Foundation
  const foundationSummary = makeTask({ name: "Foundation", parent_id: null, outline_level: 0, area: "Foundation" });
  const foundationTasks = [
    makeTask({ name: "Formwork", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 4, area: "Foundation", trade: "Concrete", responsible_company: "Core Concrete" }),
    makeTask({ name: "Rebar", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 3, area: "Foundation", trade: "Structural", responsible_company: "Steel Frame" }),
    makeTask({ name: "Pour Footings", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 2, area: "Foundation", trade: "Concrete", responsible_company: "Core Concrete" }),
    makeTask({ name: "Pour Walls", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 3, area: "Foundation", trade: "Concrete", responsible_company: "Core Concrete" }),
    makeTask({ name: "Cure", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 7, area: "Foundation", trade: "Concrete", responsible_company: "Core Concrete" }),
    makeTask({ name: "Strip Forms", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 1, area: "Foundation", trade: "Concrete", responsible_company: "Core Concrete" }),
    makeTask({ name: "Waterproofing", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 2, area: "Foundation", trade: "Waterproofing", responsible_company: "SealTech", is_long_lead: true }),
    makeTask({ name: "Backfill", parent_id: foundationSummary.task_uid, outline_level: 1, duration_days: 2, area: "Foundation", trade: "Earthwork", responsible_company: "Groundline" }),
    makeTask({ name: "Foundation Complete", parent_id: foundationSummary.task_uid, outline_level: 1, is_milestone: true, area: "Foundation", trade: "Milestone", responsible_company: "Prime GC" }),
  ];

  // 4. Structure (with nested levels)
  const structureSummary = makeTask({ name: "Structure", parent_id: null, outline_level: 0, area: "Structure" });
  const level1 = makeTask({ name: "Level 1", parent_id: structureSummary.task_uid, outline_level: 1, area: "Structure", level_floor: "Level 1" });
  const level1Tasks = [
    makeTask({ name: "Columns L1", parent_id: level1.task_uid, outline_level: 2, duration_days: 5, area: "Structure", trade: "Structural", level_floor: "Level 1", responsible_company: "Steel Frame" }),
    makeTask({ name: "Beams L1", parent_id: level1.task_uid, outline_level: 2, duration_days: 4, area: "Structure", trade: "Structural", level_floor: "Level 1", responsible_company: "Steel Frame" }),
    makeTask({ name: "Slab L1", parent_id: level1.task_uid, outline_level: 2, duration_days: 3, area: "Structure", trade: "Concrete", level_floor: "Level 1", responsible_company: "Core Concrete" }),
  ];
  const level2 = makeTask({ name: "Level 2", parent_id: structureSummary.task_uid, outline_level: 1, area: "Structure", level_floor: "Level 2" });
  const level2Tasks = [
    makeTask({ name: "Columns L2", parent_id: level2.task_uid, outline_level: 2, duration_days: 5, area: "Structure", trade: "Structural", level_floor: "Level 2", responsible_company: "Steel Frame" }),
    makeTask({ name: "Beams L2", parent_id: level2.task_uid, outline_level: 2, duration_days: 4, area: "Structure", trade: "Structural", level_floor: "Level 2", responsible_company: "Steel Frame" }),
    makeTask({ name: "Slab L2", parent_id: level2.task_uid, outline_level: 2, duration_days: 3, area: "Structure", trade: "Concrete", level_floor: "Level 2", responsible_company: "Core Concrete" }),
  ];
  const level3 = makeTask({ name: "Level 3", parent_id: structureSummary.task_uid, outline_level: 1, area: "Structure", level_floor: "Level 3" });
  const level3Tasks = [
    makeTask({ name: "Columns L3", parent_id: level3.task_uid, outline_level: 2, duration_days: 5, area: "Structure", trade: "Structural", level_floor: "Level 3", responsible_company: "Steel Frame" }),
    makeTask({ name: "Beams L3", parent_id: level3.task_uid, outline_level: 2, duration_days: 4, area: "Structure", trade: "Structural", level_floor: "Level 3", responsible_company: "Steel Frame" }),
    makeTask({ name: "Slab L3", parent_id: level3.task_uid, outline_level: 2, duration_days: 3, area: "Structure", trade: "Concrete", level_floor: "Level 3", responsible_company: "Core Concrete" }),
  ];

  // 5. Envelope
  const envelopeSummary = makeTask({ name: "Envelope", parent_id: null, outline_level: 0, area: "Envelope" });
  const envelopeTasks = [
    makeTask({ name: "Curtain Wall Procurement", parent_id: envelopeSummary.task_uid, outline_level: 1, duration_days: 15, area: "Envelope", trade: "Envelope", responsible_company: "Glassline", is_long_lead: true }),
    makeTask({ name: "Curtain Wall Install", parent_id: envelopeSummary.task_uid, outline_level: 1, duration_days: 8, area: "Envelope", trade: "Envelope", responsible_company: "Glassline" }),
    makeTask({ name: "Roof Framing", parent_id: envelopeSummary.task_uid, outline_level: 1, duration_days: 4, area: "Envelope", trade: "Roofing", responsible_company: "RoofCo" }),
    makeTask({ name: "Roofing Membrane", parent_id: envelopeSummary.task_uid, outline_level: 1, duration_days: 3, area: "Envelope", trade: "Roofing", responsible_company: "RoofCo" }),
  ];

  // 6. MEP Rough-in
  const mepSummary = makeTask({ name: "MEP Rough-in", parent_id: null, outline_level: 0, area: "MEP" });
  const mepTasks = [
    makeTask({ name: "Underslab MEP", parent_id: mepSummary.task_uid, outline_level: 1, duration_days: 3, area: "MEP", trade: "Plumbing", responsible_company: "Flow Systems" }),
    makeTask({ name: "Vertical Risers", parent_id: mepSummary.task_uid, outline_level: 1, duration_days: 4, area: "MEP", trade: "Mechanical", responsible_company: "AirWorks" }),
    makeTask({ name: "Electrical Rough-in", parent_id: mepSummary.task_uid, outline_level: 1, duration_days: 5, area: "MEP", trade: "Electrical", responsible_company: "Bright Electric" }),
    makeTask({ name: "Fire Alarm Rough-in", parent_id: mepSummary.task_uid, outline_level: 1, duration_days: 2, area: "MEP", trade: "Electrical", responsible_company: "Bright Electric", is_permit_inspection: true }),
  ];

  // 7. Interior Finishes
  const finishesSummary = makeTask({ name: "Interior Finishes", parent_id: null, outline_level: 0, area: "Finishes" });
  const finishTasks = [
    makeTask({ name: "Drywall Framing", parent_id: finishesSummary.task_uid, outline_level: 1, duration_days: 4, area: "Finishes", trade: "Interiors", responsible_company: "Fine Finish" }),
    makeTask({ name: "Drywall Board", parent_id: finishesSummary.task_uid, outline_level: 1, duration_days: 4, area: "Finishes", trade: "Interiors", responsible_company: "Fine Finish" }),
    makeTask({ name: "Painting", parent_id: finishesSummary.task_uid, outline_level: 1, duration_days: 3, area: "Finishes", trade: "Painting", responsible_company: "ColorCraft" }),
    makeTask({ name: "Ceilings", parent_id: finishesSummary.task_uid, outline_level: 1, duration_days: 3, area: "Finishes", trade: "Ceilings", responsible_company: "Fine Finish" }),
    makeTask({ name: "Flooring", parent_id: finishesSummary.task_uid, outline_level: 1, duration_days: 4, area: "Finishes", trade: "Flooring", responsible_company: "FloorWorks" }),
  ];

  link(preconTasks[0], preconTasks[1], "SS", 2, "d");
  link(preconTasks[1], preconTasks[2], "FS");
  link(preconTasks[2], preconTasks[3], "FS");
  link(preconTasks[1], preconTasks[4], "FS");
  link(preconTasks[3], preconTasks[5], "FF");
  link(preconTasks[4], preconTasks[5], "FF");

  link(preconTasks[5], siteTasks[0], "FS");
  link(siteTasks[0], siteTasks[1], "FS");
  link(siteTasks[1], siteTasks[2], "SS", 2, "d");
  link(siteTasks[1], siteTasks[3], "FS");

  link(siteTasks[2], foundationTasks[0], "FS");
  link(foundationTasks[0], foundationTasks[1], "SS", 1, "d");
  link(foundationTasks[1], foundationTasks[2], "FS");
  link(foundationTasks[2], foundationTasks[3], "FS", 1, "d");
  link(foundationTasks[3], foundationTasks[4], "FS");
  link(foundationTasks[4], foundationTasks[5], "FS");
  link(foundationTasks[5], foundationTasks[6], "FS");
  link(foundationTasks[6], foundationTasks[7], "FS");
  link(foundationTasks[7], foundationTasks[8], "FF");

  link(foundationTasks[8], level1Tasks[0], "FS");
  link(level1Tasks[0], level1Tasks[1], "FS");
  link(level1Tasks[1], level1Tasks[2], "FS");
  link(level1Tasks[2], level2Tasks[0], "FS");
  link(level2Tasks[0], level2Tasks[1], "FS");
  link(level2Tasks[1], level2Tasks[2], "FS");
  link(level2Tasks[2], level3Tasks[0], "FS");
  link(level3Tasks[0], level3Tasks[1], "FS");
  link(level3Tasks[1], level3Tasks[2], "FS");

  link(level2Tasks[0], envelopeTasks[0], "SS", 5, "d");
  link(level3Tasks[2], envelopeTasks[1], "FS");
  link(level3Tasks[1], envelopeTasks[2], "FS");
  link(envelopeTasks[2], envelopeTasks[3], "FS");

  link(foundationTasks[2], mepTasks[0], "SS", 1, "d");
  link(level1Tasks[2], mepTasks[1], "FS");
  link(level2Tasks[2], mepTasks[2], "FS");
  link(mepTasks[2], mepTasks[3], "SS", 1, "d");

  link(envelopeTasks[1], finishTasks[0], "FS");
  link(mepTasks[2], finishTasks[0], "FS");
  link(finishTasks[0], finishTasks[1], "FS");
  link(finishTasks[1], finishTasks[2], "FS");
  link(finishTasks[1], finishTasks[3], "SS", 1, "d");
  link(finishTasks[3], finishTasks[4], "FS");

  return {
    projects: [project],
    schedules: [schedule],
    tasks,
    dependencies,
    calendars: [calendar],
    savedViews: [],
    baselines: [],
    baselineTasks: [],
    importJobs: [],
    templates: [],
  };
}
