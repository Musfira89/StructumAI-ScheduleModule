import type { Dependency, Task } from "@/types";

const DURATION_RE = /^\s*(-?\d+(?:\.\d+)?)\s*([mhdw])?\s*$/i;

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
  const slashDate = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;
  const slashMatch = trimmed.match(slashDate);
  if (slashMatch) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    const yearRaw = Number(slashMatch[3]);
    const year = slashMatch[3].length === 2 ? 2000 + yearRaw : yearRaw;
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return { date: null, error: "Invalid date" };
    }
    const parsed = new Date(Date.UTC(year, month - 1, day, 8, 0, 0));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      return { date: null, error: "Invalid date" };
    }
    return { date: parsed, error: null as string | null };
  }

  const parsed = new Date(trimmed.includes("T") ? trimmed : `${trimmed}T08:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return { date: null, error: "Invalid date" };
  }
  return { date: parsed, error: null as string | null };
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
  // not "2w". Sub-day values fall through to hours / minutes. Users who
  // *want* weeks can still type "2w" and the parser will accept it.
  if (abs % dayMinutes === 0) return `${sign}${abs / dayMinutes}d`;
  if (abs % 60 === 0) return `${sign}${abs / 60}h`;
  return `${sign}${abs}m`;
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
