import type { SavedView, TimescaleLevel, ViewColumn, ViewFilter } from "@/types";

export type ViewId =
  | "primary"
  | "critical"
  | "lookahead"
  | "by_trade"
  | "by_area"
  | "milestones"
  | "logic"
  | "progress"
  | "construction";

export interface BuiltInView {
  id: ViewId;
  name: string;
  columns: ViewColumn[];
  filters: ViewFilter[];
  sort_by: SavedView["sort_by"];
  group_by: string | null;
  timescale: TimescaleLevel;
}

function cols(fields: string[]): ViewColumn[] {
  return fields.map((field) => ({ field, width: 0, visible: true }));
}

export const BUILT_IN_VIEWS: BuiltInView[] = [
  {
    id: "primary",
    name: "Primary Planning",
    columns: cols([
      "display_id",
      "wbs",
      "name",
      "predecessors",
      "duration",
      "start",
      "finish",
      "percent_complete",
      "critical",
      "total_float",
      "start_variance",
      "finish_variance",
    ]),
    filters: [],
    sort_by: null,
    group_by: null,
    timescale: "week",
  },
  {
    id: "critical",
    name: "Critical Path",
    columns: cols([
      "display_id",
      "wbs",
      "name",
      "predecessors",
      "duration",
      "start",
      "finish",
      "percent_complete",
      "critical",
      "total_float",
    ]),
    filters: [{ field: "critical", operator: "eq", value: true }],
    sort_by: null,
    group_by: null,
    timescale: "week",
  },
  {
    id: "lookahead",
    name: "Two-Week Lookahead",
    columns: cols(["display_id", "name", "start", "finish", "trade", "area", "responsible_company"]),
    filters: [{ field: "date_range", operator: "eq", value: "next_14_days" }],
    sort_by: { field: "start", direction: "asc" },
    group_by: null,
    timescale: "day",
  },
  {
    id: "by_trade",
    name: "By-Trade Lookahead",
    columns: cols(["trade", "area", "level_floor", "name", "start", "finish", "responsible_company"]),
    filters: [{ field: "date_range", operator: "eq", value: "next_14_days" }],
    sort_by: { field: "trade", direction: "asc" },
    group_by: "trade",
    timescale: "day",
  },
  {
    id: "by_area",
    name: "By-Area Lookahead",
    columns: cols(["area", "level_floor", "trade", "name", "start", "finish", "responsible_company"]),
    filters: [{ field: "date_range", operator: "eq", value: "next_14_days" }],
    sort_by: { field: "area", direction: "asc" },
    group_by: "area",
    timescale: "day",
  },
  {
    id: "milestones",
    name: "Milestones",
    columns: cols(["display_id", "name", "start", "finish", "deadline", "critical", "total_float"]),
    filters: [{ field: "milestone", operator: "eq", value: true }],
    sort_by: { field: "start", direction: "asc" },
    group_by: null,
    timescale: "week",
  },
  {
    id: "logic",
    name: "Logic",
    columns: cols([
      "display_id",
      "name",
      "predecessors",
      "successors",
      "relationship_summary",
      "total_float",
      "free_float",
      "critical",
      "deadline",
    ]),
    filters: [],
    sort_by: null,
    group_by: null,
    timescale: "week",
  },
  {
    id: "progress",
    name: "Progress",
    columns: cols([
      "display_id",
      "name",
      "start",
      "finish",
      "actual_start",
      "actual_finish",
      "remaining_duration",
      "status",
      "percent_complete",
    ]),
    filters: [],
    sort_by: null,
    group_by: null,
    timescale: "week",
  },
  {
    id: "construction",
    name: "Construction Lookahead",
    columns: cols([
      "area",
      "level_floor",
      "trade",
      "name",
      "start",
      "finish",
      "responsible_company",
      "is_long_lead",
    ]),
    filters: [{ field: "date_range", operator: "eq", value: "next_14_days" }],
    sort_by: { field: "start", direction: "asc" },
    group_by: "area",
    timescale: "day",
  },
];

/**
 * Returns the built-in view for the given id, or null if the id is unknown.
 *
 * Previously this silently returned BUILT_IN_VIEWS[0] for unknown ids,
 * which made misconfigured view references invisible during debugging.
 * Callers should fall back to a default explicitly if needed.
 */
export function getBuiltInView(id: string): BuiltInView | null {
  return BUILT_IN_VIEWS.find((view) => view.id === id) ?? null;
}

/**
 * Returns the built-in view for the given id, falling back to the
 * primary planning view. Use this only when a default is always valid.
 */
export function getBuiltInViewOrDefault(id: string): BuiltInView {
  return BUILT_IN_VIEWS.find((view) => view.id === id) ?? BUILT_IN_VIEWS[0];
}
