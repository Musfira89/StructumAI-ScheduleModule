import type { Dependency, Task } from "@/types";

const DURATION_RE = /^\s*(-?\d+(?:\.\d+)?)\s*([mhdw])?\s*$/i;
const ISO_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const MDY_DATE_RE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/;
const GRID_DATE_ERROR =
  "Invalid date. Use M/D/YY, M/D/YYYY, YYYY-MM-DD, or an ISO date/time.";

function makeUtcWorkStartDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day, 8, 0, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function parseDuration(value: string, hoursPerDay = 8) {
  const trimmed = value.trim();
  if (!trimmed) return { minutes: null as number | null, error: null as string | null };
  const match = trimmed.match(DURATION_RE);
  if (!match) return { minutes: null, error: "Invalid duration format" };
  const amount = Number(match[1]);
  const unit = (match[2]?.toLowerCase() ?? "d") as "m" | "h" | "d" | "w";
  const minutes =
    unit === "m"
      ? amount
      : unit === "h"
      ? amount * 60
      : unit === "w"
      ? amount * hoursPerDay * 60 * 5
      : amount * hoursPerDay * 60;
  return { minutes: Math.round(minutes), error: null as string | null };
}

export function parseGridDate(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return { date: null as Date | null, error: null as string | null };

  if (trimmed.includes("T")) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      return { date: null, error: GRID_DATE_ERROR };
    }
    const normalized = makeUtcWorkStartDate(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth() + 1,
      parsed.getUTCDate()
    );
    return { date: normalized ?? parsed, error: null as string | null };
  }

  const isoMatch = trimmed.match(ISO_DATE_RE);
  if (isoMatch) {
    const [, yearRaw, monthRaw, dayRaw] = isoMatch;
    const normalized = makeUtcWorkStartDate(
      Number(yearRaw),
      Number(monthRaw),
      Number(dayRaw)
    );
    if (!normalized) return { date: null, error: GRID_DATE_ERROR };
    return { date: normalized, error: null as string | null };
  }

  const mdyMatch = trimmed.match(MDY_DATE_RE);
  if (mdyMatch) {
    const [, monthRaw, dayRaw, yearRaw] = mdyMatch;
    const year = yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
    const normalized = makeUtcWorkStartDate(
      year,
      Number(monthRaw),
      Number(dayRaw)
    );
    if (!normalized) return { date: null, error: GRID_DATE_ERROR };
    return { date: normalized, error: null as string | null };
  }

  return { date: null, error: GRID_DATE_ERROR };
}

export function formatGridDate(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const year = String(date.getUTCFullYear()).slice(-2);
  return `${month}/${day}/${year}`;
}

export function formatDuration(minutes: number | null | undefined, hoursPerDay = 8) {
  if (minutes == null) return "";
  if (minutes === 0) return "0d";
  const abs = Math.abs(minutes);
  const sign = minutes < 0 ? "-" : "";
  const dayMinutes = hoursPerDay * 60;
  // Days are the primary unit. We deliberately do NOT auto-promote
  // multiples of 5 days to weeks — typing "10d" should display as "10d",
  // not "2w". Users who *want* weeks can still type "2w" and the parser
  // will accept it.
  if (abs % dayMinutes === 0) return `${sign}${abs / dayMinutes}d`;
  // Sub-day values: prefer hours, then minutes.
  if (abs < dayMinutes) {
    if (abs % 60 === 0) return `${sign}${abs / 60}h`;
    return `${sign}${abs}m`;
  }
  // POLISH: ≥ 1 day but not a whole-day multiple — show as decimal days
  // ("10.6d") rather than hours ("85h"). Parent / summary rollups are
  // almost never round days, and hour totals like "85h" or "207h" are
  // hard to relate to a project timeline. The duration parser already
  // accepts "10.6d" so this round-trips cleanly.
  const days = abs / dayMinutes;
  const rounded = Math.round(days * 10) / 10;
  return Number.isInteger(rounded)
    ? `${sign}${rounded}d`
    : `${sign}${rounded.toFixed(1)}d`;
}

export function formatFloat(minutes: number | null | undefined, hoursPerDay = 8) {
  if (minutes == null) return "";
  return formatDuration(minutes, hoursPerDay);
}

export function computeWbs(taskUid: string, tasks: Task[]) {
  const taskMap = new Map(tasks.map((task) => [task.task_uid, task]));
  const task = taskMap.get(taskUid);
  if (!task) return "";

  const parts: number[] = [];
  let current: Task | undefined = task;
  while (current) {
    const siblings = tasks
      .filter((entry) => entry.parent_id === current!.parent_id && !entry.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);
    const index = siblings.findIndex((entry) => entry.task_uid === current!.task_uid);
    parts.unshift(index + 1);
    current = current.parent_id ? taskMap.get(current.parent_id) : undefined;
  }
  return parts.join(".");
}

/**
 * Render a lag value (number or numeric string) as the suffix appended to
 * a predecessor token like "3FS+4" / "3FS-4" / "3FS+2h".
 *
 * Defensive about input shape: lag_value can arrive from the API as a
 * `number`, a numeric string ("-4"), or `null`. The previous implementation
 * tested `lag_value && lag_value !== 0` which mis-handled strings (`"0"`
 * is truthy and `"0" !== 0` is true, so a zero lag would render). It also
 * compared a possibly-string value to `0` with `>`, which works by coercion
 * but is fragile. We now coerce explicitly.
 */
export function formatLagSuffix(
  lagValue: number | string | null | undefined,
  lagUnit: string | null | undefined
): string {
  const n = Number(lagValue);
  if (!Number.isFinite(n) || n === 0) return "";
  const sign = n > 0 ? "+" : "";
  const unit = (lagUnit ?? "d") === "d" ? "" : (lagUnit ?? "");
  return `${sign}${n}${unit}`;
}

export function formatPredecessorsForTask(
  taskUid: string,
  dependencies: Dependency[],
  taskMap: Map<string, Task>
) {
  return dependencies
    .filter((dependency) => dependency.successor_task_uid === taskUid)
    .map((dependency) => {
      const pred = taskMap.get(dependency.predecessor_task_uid);
      const lag = formatLagSuffix(dependency.lag_value, dependency.lag_unit);
      return `${pred?.display_id ?? "?"}${dependency.link_type}${lag}`;
    })
    .join(",");
}

export function formatSuccessorsForTask(
  taskUid: string,
  dependencies: Dependency[],
  taskMap: Map<string, Task>
) {
  return dependencies
    .filter((dependency) => dependency.predecessor_task_uid === taskUid)
    .map((dependency) => {
      const succ = taskMap.get(dependency.successor_task_uid);
      const lag = formatLagSuffix(dependency.lag_value, dependency.lag_unit);
      return `${succ?.display_id ?? "?"}${dependency.link_type}${lag}`;
    })
    .join(",");
}

export function getTaskStatus(task: Task) {
  if (Number(task.percent_complete) >= 100 || task.actual_finish) return "Complete";
  if (Number(task.percent_complete) > 0 || task.actual_start) return "In Progress";
  return "Not Started";
}

/** Display name with "(Inspection)" appended when the task is a permit
 *  inspection. Display-only — does not modify the stored name. Skips the
 *  suffix when the user has already typed it. */
export function displayTaskName(task: Pick<Task, "name" | "is_permit_inspection">): string {
  const name = task.name ?? "";
  if (!task.is_permit_inspection) return name;
  if (/\(inspection\)\s*$/i.test(name)) return name;
  return name ? `${name} (Inspection)` : "(Inspection)";
}
