// ═══════════════════════════════════════════════════════════════
// GRID COLUMNS — Configuration
// Single source of truth for column definitions.
// ═══════════════════════════════════════════════════════════════

import type { Task } from "@/types";

export type ColumnField =
  | "display_id"
  | "wbs"
  | "name"
  | "duration"
  | "start"
  | "finish"
  | "deadline"
  | "actual_start"
  | "actual_finish"
  | "remaining_duration"
  | "predecessors"
  | "successors"
  | "relationship_summary"
  | "status"
  | "percent_complete"
  | "constraint"
  | "critical"
  | "total_float"
  | "free_float"
  | "start_variance"
  | "finish_variance"
  | "area"
  | "trade"
  | "zone"
  | "building"
  | "level_floor"
  | "work_package"
  | "responsible_company"
  | "is_long_lead"
  | "is_permit_inspection"
  | "weekend_work_override";

export type EditorType = "text" | "number" | "duration" | "date" | "predecessors" | "percent" | "boolean";

export interface ColumnDef {
  field: ColumnField;
  label: string;
  width: number;
  minWidth: number;
  align: "left" | "right" | "center";
  editable: boolean;
  editor: EditorType | null;
  sortable?: boolean;
}

export const GRID_COLUMNS: ColumnDef[] = [
  {
    field: "display_id",
    label: "ID",
    width: 56,
    minWidth: 44,
    align: "right",
    editable: false,
    editor: null,
  },
  {
    field: "wbs",
    label: "WBS",
    width: 72,
    minWidth: 56,
    align: "left",
    editable: false,
    editor: null,
  },
  {
    field: "name",
    label: "Task Name",
    width: 400,
    minWidth: 260,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "predecessors",
    label: "Predecessors",
    width: 176,
    minWidth: 120,
    align: "left",
    editable: true,
    editor: "predecessors",
  },
  {
    field: "duration",
    label: "Duration",
    width: 96,
    minWidth: 72,
    align: "right",
    editable: true,
    editor: "duration",
  },
  {
    field: "start",
    label: "Start",
    width: 104,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "date",
  },
  {
    field: "finish",
    label: "Finish",
    width: 104,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "date",
  },
  {
    field: "successors",
    label: "Successors",
    width: 140,
    minWidth: 110,
    align: "left",
    editable: false,
    editor: null,
  },
  {
    field: "relationship_summary",
    label: "Logic",
    width: 160,
    minWidth: 120,
    align: "left",
    editable: false,
    editor: null,
  },
  {
    field: "deadline",
    label: "Deadline",
    width: 104,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "date",
  },
  {
    field: "actual_start",
    label: "Actual Start",
    width: 108,
    minWidth: 92,
    align: "left",
    editable: true,
    editor: "date",
  },
  {
    field: "actual_finish",
    label: "Actual Finish",
    width: 112,
    minWidth: 96,
    align: "left",
    editable: true,
    editor: "date",
  },
  {
    field: "remaining_duration",
    label: "Remaining",
    width: 102,
    minWidth: 86,
    align: "right",
    editable: true,
    editor: "duration",
  },
  {
    field: "status",
    label: "Status",
    width: 112,
    minWidth: 96,
    align: "center",
    editable: false,
    editor: null,
    sortable: true,
  },
  {
    field: "percent_complete",
    label: "% Complete",
    width: 100,
    minWidth: 80,
    align: "right",
    editable: true,
    editor: "percent",
  },
  {
    field: "constraint",
    label: "Constraint",
    width: 104,
    minWidth: 90,
    align: "left",
    editable: false,
    editor: null,
  },
  {
    field: "critical",
    label: "Critical",
    width: 82,
    minWidth: 72,
    align: "center",
    editable: false,
    editor: null,
    sortable: true,
  },
  {
    field: "total_float",
    label: "Total Float",
    width: 104,
    minWidth: 88,
    align: "right",
    editable: false,
    editor: null,
    sortable: true,
  },
  {
    field: "free_float",
    label: "Free Float",
    width: 96,
    minWidth: 84,
    align: "right",
    editable: false,
    editor: null,
    sortable: true,
  },
  {
    field: "start_variance",
    label: "Start Var.",
    width: 96,
    minWidth: 84,
    align: "right",
    editable: false,
    editor: null,
    sortable: true,
  },
  {
    field: "finish_variance",
    label: "Finish Var.",
    width: 96,
    minWidth: 84,
    align: "right",
    editable: false,
    editor: null,
    sortable: true,
  },
  {
    field: "area",
    label: "Area",
    width: 112,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "trade",
    label: "Trade",
    width: 112,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "zone",
    label: "Zone",
    width: 96,
    minWidth: 76,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "building",
    label: "Building",
    width: 112,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "level_floor",
    label: "Level/Floor",
    width: 112,
    minWidth: 88,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "work_package",
    label: "Work Package",
    width: 136,
    minWidth: 112,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "responsible_company",
    label: "Responsible Co.",
    width: 168,
    minWidth: 132,
    align: "left",
    editable: true,
    editor: "text",
  },
  {
    field: "is_long_lead",
    label: "Long Lead",
    width: 92,
    minWidth: 80,
    align: "center",
    editable: true,
    editor: "boolean",
  },
  {
    field: "is_permit_inspection",
    label: "Permit/Inspect",
    width: 116,
    minWidth: 96,
    align: "center",
    editable: true,
    editor: "boolean",
  },
  {
    field: "weekend_work_override",
    label: "Weekend Work",
    width: 110,
    minWidth: 90,
    align: "center",
    editable: true,
    editor: "boolean",
  },
];

export const ROW_HEIGHT = 32;
// Must match TIMESCALE_HEADER_HEIGHT in lib/gantt/timescale.ts — the
// grid header (column titles in the left pane) and the Gantt header
// (timescale on the right pane) sit on the same horizontal line.
export const HEADER_HEIGHT = 60;
export const INDENT_PX = 16;
