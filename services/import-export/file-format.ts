import ExcelJS from "exceljs";
import type { Dependency, ScheduleBaselineTask, Task } from "@/types";
import { parseDuration, parseGridDate, formatDuration, formatFloat, formatGridDate, formatPredecessorsForTask, computeWbs } from "@/lib/grid-helpers";

export type ImportFileType = "csv" | "xlsx" | "json";

export interface ParsedImportFile {
  fields: string[];
  rows: Record<string, string>[];
  warnings: string[];
}

export const IMPORT_FIELDS = [
  "display_id",
  "wbs",
  "outline_level",
  "name",
  "duration",
  "start",
  "finish",
  "predecessors",
  "is_milestone",
  "deadline",
  "percent_complete",
  "actual_start",
  "actual_finish",
  "remaining_duration",
  "area",
  "trade",
  "zone",
  "building",
  "level_floor",
  "work_package",
  "responsible_company",
  "is_long_lead",
  "is_permit_inspection",
  "weekend_work_override",
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ImportMapping = Partial<Record<ImportField, string>>;

const FIELD_ALIASES: Record<ImportField, string[]> = {
  display_id: ["id", "task id", "display id"],
  wbs: ["wbs", "wbs code"],
  outline_level: ["outline level", "outline_level", "level", "indent"],
  name: ["task name", "name", "activity name", "activity"],
  duration: ["duration", "dur"],
  start: ["start", "start date", "start_at"],
  finish: ["finish", "finish date", "finish_at", "end", "end date"],
  predecessors: ["predecessors", "predecessor", "pred", "logic"],
  is_milestone: ["milestone", "is milestone", "is_milestone"],
  deadline: ["deadline"],
  percent_complete: ["% complete", "percent complete", "percent_complete", "complete"],
  actual_start: ["actual start", "actual_start"],
  actual_finish: ["actual finish", "actual_finish"],
  remaining_duration: ["remaining", "remaining duration", "remaining_duration"],
  area: ["area"],
  trade: ["trade", "discipline"],
  zone: ["zone"],
  building: ["building"],
  level_floor: ["level/floor", "floor", "level", "level_floor"],
  work_package: ["work package", "work_package"],
  responsible_company: ["responsible company", "responsible_company", "company"],
  is_long_lead: ["long lead", "long-lead", "is_long_lead"],
  is_permit_inspection: ["permit/inspection", "permit inspection", "inspection", "is_permit_inspection"],
  weekend_work_override: ["weekend work", "weekend_work_override", "weekend override"],
};

const EXPORT_LABELS: Record<string, string> = {
  display_id: "ID",
  wbs: "WBS",
  name: "Task Name",
  duration: "Duration",
  start: "Start",
  finish: "Finish",
  deadline: "Deadline",
  actual_start: "Actual Start",
  actual_finish: "Actual Finish",
  remaining_duration: "Remaining",
  predecessors: "Predecessors",
  percent_complete: "% Complete",
  critical: "Critical",
  total_float: "Total Float",
  free_float: "Free Float",
  start_variance: "Start Variance",
  finish_variance: "Finish Variance",
  area: "Area",
  trade: "Trade",
  zone: "Zone",
  building: "Building",
  level_floor: "Level/Floor",
  work_package: "Work Package",
  responsible_company: "Responsible Company",
  is_long_lead: "Long Lead",
  is_permit_inspection: "Permit/Inspection",
  weekend_work_override: "Weekend Work",
  outline_level: "Outline Level",
  is_milestone: "Milestone",
};

export function detectFileType(filename: string, contentType?: string | null): ImportFileType {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".json") || contentType?.includes("json")) return "json";
  if (lower.endsWith(".csv") || contentType?.includes("csv")) return "csv";
  throw new Error("Unsupported file type. Upload CSV, Excel (.xlsx), or JSON.");
}

export async function parseImportFile(
  buffer: Buffer,
  filename: string,
  contentType?: string | null
): Promise<ParsedImportFile> {
  const type = detectFileType(filename, contentType);
  if (type === "json") return parseJson(buffer);
  if (type === "csv") return parseCsv(buffer.toString("utf8"));
  return parseXlsx(buffer);
}

function normalizeHeader(value: unknown) {
  return String(value ?? "").trim();
}

function rowHasData(row: Record<string, string>) {
  return Object.values(row).some((value) => value.trim() !== "");
}

function parseJson(buffer: Buffer): ParsedImportFile {
  const parsed = JSON.parse(buffer.toString("utf8"));
  const rows = Array.isArray(parsed) ? parsed : parsed.tasks;
  if (!Array.isArray(rows)) throw new Error("JSON import must be an array or { tasks: [] }.");

  const normalized = rows.map((row) => {
    const obj: Record<string, string> = {};
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      obj[key] = value == null ? "" : String(value);
    }
    return obj;
  });
  const fields = Array.from(new Set(normalized.flatMap((row) => Object.keys(row))));
  return { fields, rows: normalized.filter(rowHasData), warnings: [] };
}

function parseCsv(text: string): ParsedImportFile {
  const rows = parseCsvRows(text);
  if (rows.length === 0) return { fields: [], rows: [], warnings: ["CSV file has no rows."] };

  const headers = rows[0].map(normalizeHeader);
  const data = rows.slice(1).map((cells) => {
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      if (header) row[header] = cells[index] ?? "";
    });
    return row;
  });
  return { fields: headers.filter(Boolean), rows: data.filter(rowHasData), warnings: [] };
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let current = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      i++;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      row.push(current);
      current = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i++;
      row.push(current);
      rows.push(row);
      current = "";
      row = [];
    } else {
      current += char;
    }
  }

  if (current || row.length > 0) {
    row.push(current);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

async function parseXlsx(buffer: Buffer): Promise<ParsedImportFile> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return { fields: [], rows: [], warnings: ["Workbook has no worksheets."] };

  const headerRow = worksheet.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber - 1] = normalizeHeader(cell.text || cell.value);
  });

  const rows: Record<string, string>[] = [];
  worksheet.eachRow({ includeEmpty: false }, (excelRow, rowNumber) => {
    if (rowNumber === 1) return;
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      if (!header) return;
      const cell = excelRow.getCell(index + 1);
      row[header] = cell.text || String(cell.value ?? "");
    });
    if (rowHasData(row)) rows.push(row);
  });

  return { fields: headers.filter(Boolean), rows, warnings: [] };
}

export function inferMapping(fields: string[]): ImportMapping {
  const normalizedFields = new Map(fields.map((f) => [f.trim().toLowerCase(), f]));
  const mapping: ImportMapping = {};

  for (const target of IMPORT_FIELDS) {
    for (const alias of FIELD_ALIASES[target]) {
      const exact = normalizedFields.get(alias);
      if (exact) {
        mapping[target] = exact;
        break;
      }
    }
  }

  return mapping;
}

export function readMapped(row: Record<string, string>, mapping: ImportMapping, field: ImportField) {
  const source = mapping[field];
  return source ? (row[source] ?? "").trim() : "";
}

export function parseImportedDate(value: string): string | null {
  if (!value) return null;
  const grid = parseGridDate(value);
  if (grid.date) return grid.date.toISOString();
  const native = new Date(value);
  return Number.isNaN(native.getTime()) ? null : native.toISOString();
}

export function parseImportedBool(value: string): boolean {
  return ["true", "yes", "y", "1", "x"].includes(value.trim().toLowerCase());
}

export function parseImportedDuration(value: string, hoursPerDay: number) {
  if (!value.trim()) return null;
  const parsed = parseDuration(value, hoursPerDay);
  if (parsed.error || parsed.minutes === null) {
    const asNumber = Number(value);
    return Number.isFinite(asNumber) ? Math.round(asNumber * hoursPerDay * 60) : null;
  }
  return parsed.minutes;
}

export function buildUnsupportedColumnWarnings(fields: string[], mapping: ImportMapping) {
  const used = new Set(Object.values(mapping).filter(Boolean));
  return fields
    .filter((field) => !used.has(field))
    .map((field) => `Column '${field}' ignored - not supported or not mapped in this version.`);
}

export function valueForExport(
  field: string,
  task: Task,
  allTasks: Task[],
  dependencies: Dependency[],
  taskMap: Map<string, Task>,
  baselineTaskMap: Map<string, ScheduleBaselineTask>,
  hoursPerDay: number
): string | number | boolean | null {
  switch (field) {
    case "display_id":
      return task.display_id;
    case "wbs":
      return computeWbs(task.task_uid, allTasks);
    case "outline_level":
      return task.outline_level;
    case "name":
      return task.name;
    case "duration":
      return task.is_milestone ? "0d" : formatDuration(task.duration_minutes, hoursPerDay);
    case "start":
      return formatGridDate(task.start_at);
    case "finish":
      return formatGridDate(task.finish_at);
    case "deadline":
      return formatGridDate(task.deadline);
    case "actual_start":
      return formatGridDate(task.actual_start);
    case "actual_finish":
      return formatGridDate(task.actual_finish);
    case "remaining_duration":
      return formatDuration(task.remaining_minutes ?? task.duration_minutes, hoursPerDay);
    case "predecessors":
      return formatPredecessorsForTask(task.task_uid, dependencies, taskMap);
    case "percent_complete":
      return Number(task.percent_complete) || 0;
    case "critical":
      return task.is_critical ? "Yes" : "No";
    case "total_float":
      return formatFloat(task.total_float_min, hoursPerDay);
    case "free_float":
      return formatFloat(task.free_float_min, hoursPerDay);
    case "start_variance":
      return formatVariance(task.start_at, baselineTaskMap.get(task.task_uid)?.baseline_start, hoursPerDay);
    case "finish_variance":
      return formatVariance(task.finish_at, baselineTaskMap.get(task.task_uid)?.baseline_finish, hoursPerDay);
    case "area":
    case "trade":
    case "zone":
    case "building":
    case "level_floor":
    case "work_package":
    case "responsible_company":
      return (task as unknown as Record<string, string | null>)[field] ?? "";
    case "is_long_lead":
      return task.is_long_lead ? "Yes" : "No";
    case "is_permit_inspection":
      return task.is_permit_inspection ? "Yes" : "No";
    case "is_milestone":
      return task.is_milestone ? "Yes" : "No";
    default:
      return "";
  }
}

function formatVariance(
  current: string | null | undefined,
  baseline: string | null | undefined,
  hoursPerDay: number
) {
  if (!current || !baseline) return "";
  const currentTime = new Date(current).getTime();
  const baselineTime = new Date(baseline).getTime();
  if (Number.isNaN(currentTime) || Number.isNaN(baselineTime)) return "";
  const minutes = Math.round((currentTime - baselineTime) / (1000 * 60));
  if (minutes === 0) return "0d";
  return `${minutes > 0 ? "+" : "-"}${formatDuration(Math.abs(minutes), hoursPerDay)}`;
}

export function exportHeader(field: string) {
  return EXPORT_LABELS[field] ?? field;
}

export function toCsv(rows: Record<string, unknown>[]) {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const escape = (value: unknown) => {
    const raw = value == null ? "" : String(value);
    return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
  };
  return [
    headers.map(escape).join(","),
    ...rows.map((row) => headers.map((header) => escape(row[header])).join(",")),
  ].join("\n");
}

export async function toXlsx(rows: Record<string, unknown>[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Schedule Export");
  const headers = rows.length > 0 ? Object.keys(rows[0]) : ["No Data"];
  worksheet.columns = headers.map((header) => ({
    header,
    key: header,
    width: Math.max(12, Math.min(32, header.length + 4)),
  }));
  rows.forEach((row) => worksheet.addRow(row));
  worksheet.getRow(1).font = { bold: true };
  worksheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEFF6F5" },
  };
  worksheet.columns.forEach((column) => {
    let max = String(column.header ?? "").length;
    column.eachCell?.({ includeEmpty: false }, (cell) => {
      max = Math.max(max, String(cell.value ?? "").length);
    });
    column.width = Math.max(12, Math.min(40, max + 3));
  });
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
