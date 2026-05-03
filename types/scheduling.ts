// TYPES — Scheduling Module
// Shared between frontend and backend

// ── Enums / Literal Unions ─────────────────────────────────────

export type LinkType = "FS" | "SS" | "FF" | "SF";
export type LagUnit = "m" | "h" | "d" | "w"; // minutes, hours, days, weeks
export type ConstraintType = "ASAP" | "SNET" | "FNET" | "MSO" | "MFO";
export type DurationUnit = "m" | "h" | "d" | "w";
export type TimescaleLevel = "day" | "week" | "month" | "quarter";

// ── Calendar ───────────────────────────────────────────────────

/** A single working-time window, e.g. ["08:00","17:00"] */
export type TimeWindow = [string, string];

/** Working hours per day-of-week. Empty array = non-working day */
export interface WorkWeek {
  mon: TimeWindow[];
  tue: TimeWindow[];
  wed: TimeWindow[];
  thu: TimeWindow[];
  fri: TimeWindow[];
  sat: TimeWindow[];
  sun: TimeWindow[];
}

export interface Holiday {
  date: string;          // ISO date "2026-12-25"
  label: string;         // "Christmas Day"
}

export interface CalendarException {
  date: string;          // ISO date
  is_working: boolean;   // true = override to working, false = override to non-working
  windows: TimeWindow[]; // custom hours if is_working=true
  label: string;
}

export interface Calendar {
  id: string;
  tenant_id: string;
  project_id: string;
  name: string;
  is_default: boolean;
  workweek: WorkWeek;
  holidays: Holiday[];
  exceptions: CalendarException[];
  hours_per_day: number;
  timezone: string;
  allow_weekend_work: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export type CalendarCreate = Pick<Calendar, "name" | "workweek" | "hours_per_day" | "timezone"> & {
  is_default?: boolean;
  holidays?: Holiday[];
  exceptions?: CalendarException[];
  allow_weekend_work?: boolean;
};

export type CalendarUpdate = Partial<CalendarCreate>;

// ── Schedule ───────────────────────────────────────────────────

export interface Schedule {
  id: string;
  tenant_id: string;
  project_id: string;
  name: string;
  project_start_date: string;   // ISO date
  timezone: string;
  default_calendar_id: string | null;
  critical_threshold: number;
  view_state: Record<string, unknown>;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ScheduleCreate = Pick<Schedule, "name" | "project_start_date"> & {
  timezone?: string;
  default_calendar_id?: string;
};

export type ScheduleUpdate = Partial<Pick<Schedule, "name" | "project_start_date" | "timezone" | "default_calendar_id" | "critical_threshold" | "view_state">>;

export interface ProjectRecord {
  id: string;
  tenant_id: string;
  name: string;
  code: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

// ── Task ───────────────────────────────────────────────────────

export interface Task {
  task_uid: string;
  schedule_id: string;
  tenant_id: string;
  project_id: string;
  display_id: number;
  wbs: string | null;
  parent_id: string | null;
  outline_level: number;
  sort_order: number;
  name: string;
  duration_minutes: number;
  start_at: string | null;
  finish_at: string | null;
  is_milestone: boolean;
  is_summary: boolean;
  calendar_id: string | null;

  // Constraints
  constraint_type: ConstraintType;
  constraint_date: string | null;
  deadline: string | null;

  // Progress
  percent_complete: number;
  actual_start: string | null;
  actual_finish: string | null;
  remaining_minutes: number | null;

  // Scheduling engine outputs (computed, not user-editable)
  is_critical: boolean;
  total_float_min: number | null;
  free_float_min: number | null;
  early_start: string | null;
  early_finish: string | null;
  late_start: string | null;
  late_finish: string | null;

  // Custom / construction fields
  notes: string | null;
  custom_fields: Record<string, unknown>;
  area: string | null;
  trade: string | null;
  zone: string | null;
  building: string | null;
  level_floor: string | null;
  work_package: string | null;
  responsible_company: string | null;
  is_long_lead: boolean;
  is_permit_inspection: boolean;
  /** When true, this task treats both Saturday AND Sunday as working days (legacy — use sat_work_override / sun_work_override instead) */
  weekend_work_override: boolean;
  /** When true, this task treats Saturday as a working day regardless of the calendar setting */
  sat_work_override: boolean;
  /** When true, this task treats Sunday as a working day regardless of the calendar setting */
  sun_work_override: boolean;

  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export type TaskCreate = Pick<Task, "name"> & {
  parent_id?: string | null;
  duration_minutes?: number;
  is_milestone?: boolean;
  start_at?: string | null;
  calendar_id?: string | null;
  constraint_type?: ConstraintType;
  constraint_date?: string | null;
  deadline?: string | null;
  notes?: string | null;
  custom_fields?: Record<string, unknown>;
  area?: string | null;
  trade?: string | null;
  zone?: string | null;
  building?: string | null;
  level_floor?: string | null;
  work_package?: string | null;
  responsible_company?: string | null;
  is_long_lead?: boolean;
  is_permit_inspection?: boolean;
  weekend_work_override?: boolean;
  sat_work_override?: boolean;
  sun_work_override?: boolean;
  /** Optional: insert after this task_uid for sort_order placement */
  insert_after?: string | null;
};

export type TaskUpdate = Partial<
  Pick<
    Task,
    | "name"
    | "parent_id"
    | "duration_minutes"
    | "is_milestone"
    | "start_at"
    | "finish_at"
    | "calendar_id"
    | "constraint_type"
    | "constraint_date"
    | "deadline"
    | "percent_complete"
    | "actual_start"
    | "actual_finish"
    | "remaining_minutes"
    | "notes"
    | "custom_fields"
    | "area"
    | "trade"
    | "zone"
    | "building"
    | "level_floor"
    | "work_package"
    | "responsible_company"
    | "is_long_lead"
    | "is_permit_inspection"
    | "weekend_work_override"
    | "sat_work_override"
    | "sun_work_override"
  >
>;

// ── Dependency ─────────────────────────────────────────────────

export interface Dependency {
  id: string;
  schedule_id: string;
  tenant_id: string;
  project_id: string;
  predecessor_task_uid: string;
  successor_task_uid: string;
  link_type: LinkType;
  lag_value: number;
  lag_unit: LagUnit;
  is_driving: boolean;
  created_at: string;
  updated_at: string;
}

export type DependencyCreate = {
  predecessor_task_uid: string;
  successor_task_uid: string;
  link_type?: LinkType;
  lag_value?: number;
  lag_unit?: LagUnit;
};

export type DependencyUpdate = Partial<Pick<Dependency, "link_type" | "lag_value" | "lag_unit">>;

// ── Predecessor Parser ─────────────────────────────────────────

/** Parsed result from a predecessor string like "12FS+3d" */
export interface ParsedPredecessor {
  display_id: number;
  link_type: LinkType;
  lag_value: number;
  lag_unit: LagUnit;
}

// ── Hierarchy / UI helpers ─────────────────────────────────────

export interface TaskNode extends Task {
  children: TaskNode[];
  expanded: boolean;
  /** Depth in pixels for indent rendering = outline_level * INDENT_PX */
  depth_px: number;
}

// ── Batch operations ───────────────────────────────────────────

export type BatchOp =
  | { op: "create"; data: TaskCreate }
  | { op: "update"; task_uid: string; data: TaskUpdate }
  | { op: "delete"; task_uid: string };

export interface ReorderOp {
  task_uid: string;
  new_sort_order: number;
  new_outline_level: number;
  new_parent_id: string | null;
}

// ── Recalc result ──────────────────────────────────────────────

export interface RecalcResult {
  /** Task UIDs that were recomputed (for targeted UI refresh) */
  affected_task_uids: string[];
  /** Updated task rows (only the changed fields) */
  updated_tasks: Pick<
    Task,
    | "task_uid"
    | "start_at"
    | "finish_at"
    | "duration_minutes"
    | "early_start"
    | "early_finish"
    | "late_start"
    | "late_finish"
    | "total_float_min"
    | "free_float_min"
    | "is_critical"
    | "is_summary"
    | "percent_complete"
  >[];
  /** Warnings (deadline violations, constraint conflicts) */
  warnings: RecalcWarning[];
}

export interface CircularDependencyPayload {
  code: "CIRCULAR_DEPENDENCY";
  message: string;
  chain_task_uids: string[];
  chain_task_names: string[];
}





export interface RecalcWarning {
  task_uid: string;
  type: "deadline_violation" | "constraint_conflict" | "negative_float";
  message: string;
}

// ── API envelope ───────────────────────────────────────────────

export interface ApiResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
  message: string;
}

// ── View (saved view config) ───────────────────────────────────

export interface SavedView {
  id: string;
  schedule_id: string;
  tenant_id: string;
  name: string;
  is_default: boolean;
  columns: ViewColumn[];
  filters: ViewFilter[];
  sort_by: { field: string; direction: "asc" | "desc" } | null;
  group_by: string | null;
  timescale: TimescaleLevel;
  /** When set, only these tasks appear in the view (manual selection). */
  task_uids: string[] | null;
  created_at: string;
  updated_at: string;
}

export type SavedViewCreate = Pick<
  SavedView,
  "name" | "columns" | "filters" | "sort_by" | "group_by" | "timescale"
> & {
  is_default?: boolean;
  task_uids?: string[] | null;
};

export type SavedViewUpdate = Partial<SavedViewCreate>;

export interface ViewColumn {
  field: string;
  width: number;
  visible: boolean;
}

export interface ViewFilter {
  field: string;
  operator: "eq" | "neq" | "gt" | "lt" | "gte" | "lte" | "contains" | "in";
  value: unknown;
}

// -- Baseline ---------------------------------------------------------------

export interface ScheduleBaseline {
  baseline_id: string;
  schedule_id: string;
  tenant_id: string;
  project_id: string;
  name: string;
  captured_at: string;
  s3_key: string | null;
  created_at: string;
}

export interface ScheduleBaselineTask {
  baseline_task_uid: string;
  baseline_id: string;
  task_uid: string;
  display_id: number;
  task_name: string;
  baseline_start: string | null;
  baseline_finish: string | null;
  baseline_duration_minutes: number;
}

export interface BaselineSnapshot {
  baseline: ScheduleBaseline;
  tasks: ScheduleBaselineTask[];
}

// ── Schedule Templates ────────────────────────────────────────

/** A task blueprint stored inside a template (no schedule_id, no computed fields) */
export interface TemplateBlueprintTask {
  /** Temporary ID used within the template for parent/dependency references */
  ref_id: string;
  parent_ref_id: string | null;
  outline_level: number;
  sort_order: number;
  name: string;
  duration_minutes: number;
  is_milestone: boolean;
  constraint_type: ConstraintType;
  notes: string | null;
  // Construction fields
  area: string | null;
  trade: string | null;
  zone: string | null;
  building: string | null;
  level_floor: string | null;
  work_package: string | null;
  responsible_company: string | null;
  is_long_lead: boolean;
  is_permit_inspection: boolean;
}

/** A dependency blueprint stored inside a template */
export interface TemplateBlueprintDependency {
  predecessor_ref_id: string;
  successor_ref_id: string;
  link_type: LinkType;
  lag_value: number;
  lag_unit: LagUnit;
}

/** The full template record */
export interface ScheduleTemplate {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  category: string;
  /** Whether this is a built-in system template (cannot be deleted by user) */
  is_builtin: boolean;
  task_count: number;
  dependency_count: number;
  tasks: TemplateBlueprintTask[];
  dependencies: TemplateBlueprintDependency[];
  /** Calendar settings from the source schedule */
  calendar: {
    workweek: WorkWeek;
    holidays: Holiday[];
    hours_per_day: number;
  } | null;
  created_at: string;
  updated_at: string;
}

export type ScheduleTemplateCreate = Pick<
  ScheduleTemplate,
  "name" | "description" | "category"
>;

export type ScheduleTemplateApply = {
  name: string;
  project_start_date: string;
  timezone?: string;
}
