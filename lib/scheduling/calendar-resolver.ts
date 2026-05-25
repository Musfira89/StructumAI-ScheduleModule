// ═══════════════════════════════════════════════════════════════
// CALENDAR RESOLVER — Working-time date math
// All date calculations honor working time: skip weekends,
// holidays, exceptions. Snap to valid working-time boundaries.
//
// PURE functions — no DB access. Runs in Web Worker or Node.js.
// ═══════════════════════════════════════════════════════════════

import type { WorkWeek, Holiday, CalendarException, TimeWindow } from "@/types";

export interface CalendarData {
  workweek: WorkWeek;
  holidays: Holiday[];
  exceptions: CalendarException[];
  hours_per_day: number;
  timezone: string;
  /** When true, sat/sun are treated as working days using the Monday pattern */
  allow_weekend_work?: boolean;
}

const DAY_KEYS: (keyof WorkWeek)[] = [
  "sun", "mon", "tue", "wed", "thu", "fri", "sat",
];

// ── Core working-time checks ───────────────────────────────────

/**
 * Get working time windows for a specific date, considering
 * the workweek pattern, holidays, and exceptions.
 */
// ── Indexed calendar cache for O(1) lookups ──────────────────
const calendarIndexCache = new WeakMap<CalendarData, {
  exceptionMap: Map<string, CalendarException>;
  holidaySet: Set<string>;
}>();

function getCalendarIndex(calendar: CalendarData) {
  let idx = calendarIndexCache.get(calendar);
  if (!idx) {
    idx = {
      exceptionMap: new Map(calendar.exceptions.map((e) => [e.date, e])),
      holidaySet: new Set(calendar.holidays.map((h) => h.date)),
    };
    calendarIndexCache.set(calendar, idx);
  }
  return idx;
}

export function getWorkingWindows(
  date: Date,
  calendar: CalendarData
): TimeWindow[] {
  const isoDate = toISODate(date);
  const { exceptionMap, holidaySet } = getCalendarIndex(calendar);

  // 1. Check exceptions first (override everything) — O(1)
  const exception = exceptionMap.get(isoDate);
  if (exception) {
    return exception.is_working ? exception.windows : [];
  }

  // 2. Check holidays (non-working) — O(1)
  if (holidaySet.has(isoDate)) return [];

  // 3. Fall back to workweek pattern
  const dayOfWeek = date.getDay(); // 0=Sun, 6=Sat
  const dayKey = DAY_KEYS[dayOfWeek];
  const windows = calendar.workweek[dayKey] ?? [];

  // Legacy/global weekend flag: only fall back to Monday's pattern when
  // BOTH weekend days are otherwise empty. This preserves old
  // "work weekends" behavior without breaking the newer day-specific
  // Saturday/Sunday controls.
  const hasExplicitWeekendPattern =
    (calendar.workweek.sat?.length ?? 0) > 0 ||
    (calendar.workweek.sun?.length ?? 0) > 0;
  if (
    windows.length === 0 &&
    (dayOfWeek === 0 || dayOfWeek === 6) &&
    calendar.allow_weekend_work &&
    !hasExplicitWeekendPattern
  ) {
    return calendar.workweek.mon ?? [];
  }

  return windows;
}

/**
 * Check if a specific date is a working day.
 */
export function isWorkingDay(date: Date, calendar: CalendarData): boolean {
  return getWorkingWindows(date, calendar).length > 0;
}

/**
 * Get total working minutes in a specific day.
 */
export function getWorkingMinutesInDay(
  date: Date,
  calendar: CalendarData
): number {
  const windows = getWorkingWindows(date, calendar);
  return windows.reduce((total, [start, end]) => {
    return total + timeToMinutes(end) - timeToMinutes(start);
  }, 0);
}

// ── Date arithmetic ────────────────────────────────────────────

/**
 * Add a duration (in minutes) to a start date, skipping non-working time.
 * Returns the resulting finish date/time.
 */
export function addWorkingMinutes(
  startDate: Date,
  durationMinutes: number,
  calendar: CalendarData
): Date {
  if (durationMinutes === 0) return new Date(startDate);
  if (durationMinutes < 0) {
    return subtractWorkingMinutes(startDate, Math.abs(durationMinutes), calendar);
  }

  let remaining = durationMinutes;
  let current = snapToWorkingStart(startDate, calendar);

  // Safety limit to prevent infinite loops
  const MAX_ITERATIONS = 10000;
  let iterations = 0;

  while (remaining > 0 && iterations < MAX_ITERATIONS) {
    iterations++;
    const windows = getWorkingWindows(current, calendar);

    if (windows.length === 0) {
      // Non-working day, skip to next day
      current = nextDayStart(current);
      continue;
    }

    const currentMinuteOfDay = current.getHours() * 60 + current.getMinutes();

    for (const [winStart, winEnd] of windows) {
      const winStartMin = timeToMinutes(winStart);
      const winEndMin = timeToMinutes(winEnd);

      // Skip windows that are entirely before current time
      if (currentMinuteOfDay >= winEndMin) continue;

      const effectiveStart = Math.max(currentMinuteOfDay, winStartMin);
      const available = winEndMin - effectiveStart;

      if (remaining <= available) {
        // Fits within this window
        const finishMinute = effectiveStart + remaining;
        const result = new Date(current);
        result.setHours(Math.floor(finishMinute / 60), finishMinute % 60, 0, 0);
        return result;
      }

      remaining -= available;
    }

    // Exhausted all windows for today, move to next day
    current = nextDayStart(current);
  }

  return current; // fallback
}

/**
 * Subtract working minutes from a date (for backward pass).
 */
function subtractWorkingMinutes(
  fromDate: Date,
  durationMinutes: number,
  calendar: CalendarData
): Date {
  let remaining = durationMinutes;
  let current = snapToWorkingEnd(fromDate, calendar);

  const MAX_ITERATIONS = 10000;
  let iterations = 0;

  while (remaining > 0 && iterations < MAX_ITERATIONS) {
    iterations++;
    const windows = getWorkingWindows(current, calendar);

    if (windows.length === 0) {
      current = prevDayEnd(current, calendar);
      continue;
    }

    const currentMinuteOfDay = current.getHours() * 60 + current.getMinutes();

    // Iterate windows in reverse
    for (let i = windows.length - 1; i >= 0; i--) {
      const [winStart, winEnd] = windows[i];
      const winStartMin = timeToMinutes(winStart);
      const winEndMin = timeToMinutes(winEnd);

      if (currentMinuteOfDay <= winStartMin) continue;

      const effectiveEnd = Math.min(currentMinuteOfDay, winEndMin);
      const available = effectiveEnd - winStartMin;

      if (remaining <= available) {
        const resultMinute = effectiveEnd - remaining;
        const result = new Date(current);
        result.setHours(Math.floor(resultMinute / 60), resultMinute % 60, 0, 0);
        return result;
      }

      remaining -= available;
    }

    current = prevDayEnd(current, calendar);
  }

  return current;
}

/**
 * Calculate working minutes between two dates.
 */
export function getWorkingMinutesBetween(
  start: Date,
  end: Date,
  calendar: CalendarData
): number {
  if (start >= end) return 0;

  let total = 0;
  let current = new Date(start);

  const MAX_ITERATIONS = 10000;
  let iterations = 0;

  while (current < end && iterations < MAX_ITERATIONS) {
    iterations++;
    const windows = getWorkingWindows(current, calendar);

    if (windows.length === 0) {
      current = nextDayStart(current);
      continue;
    }

    const currentMin = current.getHours() * 60 + current.getMinutes();
    const endOfDay = isSameDay(current, end)
      ? end.getHours() * 60 + end.getMinutes()
      : 24 * 60;

    for (const [winStart, winEnd] of windows) {
      const ws = timeToMinutes(winStart);
      const we = timeToMinutes(winEnd);

      const effectiveStart = Math.max(currentMin, ws);
      const effectiveEnd = Math.min(endOfDay, we);

      if (effectiveStart < effectiveEnd) {
        total += effectiveEnd - effectiveStart;
      }
    }

    if (isSameDay(current, end)) break;
    current = nextDayStart(current);
  }

  return total;
}

/**
 * Compute the effective hours-per-day from a workweek's daily windows.
 *
 * WHY this exists:
 *   The calendar has TWO pieces of related data — a `hours_per_day`
 *   number and a `workweek` of time-of-day windows. When these two
 *   disagree, scheduling math breaks: e.g. a workweek of 08:00–17:00
 *   (9 hours of real working time per day) paired with hours_per_day=8
 *   means the engine treats "1d" as 480 minutes, but the calendar's
 *   actual working window is 540 minutes. The 60-minute mismatch causes
 *   a 1-day task that has a predecessor to spill into the next calendar
 *   day, even though there is plenty of room in the same day.
 *
 *   By deriving hours_per_day directly from the workweek's minutes per
 *   day, "1d" ALWAYS equals "one full calendar working day". A 1d task
 *   that starts at the beginning of its day's window finishes at the
 *   end of the same window — no rollover, no surprise multi-day spans.
 *
 * Strategy (updated 2026-05-24 — P0 fix for duration drift):
 *   1. Collect the working-minute totals for every weekday with a
 *      non-empty window.
 *   2. If the supplied `fallback` (the stored hours_per_day) is
 *      consistent with the calendar — i.e. it matches any weekday's
 *      hours OR fits within the max weekday's window — RETURN
 *      `fallback`. This keeps existing schedules stable when only
 *      one short weekday (e.g. half-day Friday) exists.
 *   3. Otherwise return the MEDIAN of the weekday hours. Median is
 *      more representative than "first day" (the old behaviour),
 *      which produced 4h on a Mon-half-day / Tue–Fri-full-day
 *      calendar and made every "1d" task render as two columns.
 *   4. If no weekday has any working time at all, return fallback.
 *
 * This deliberately privileges the user's *stated* hours_per_day
 * over a derived guess when the two are compatible — that's what
 * the user typed when they set up the project, so it's the right
 * unit for the Duration column.
 */
export function computeEffectiveHoursPerDay(
  workweek: WorkWeek,
  fallback: number
): number {
  const order: (keyof WorkWeek)[] = [
    "mon", "tue", "wed", "thu", "fri", "sat", "sun",
  ];
  const dailyHours: number[] = [];
  for (const day of order) {
    const windows = workweek?.[day] ?? [];
    if (windows.length === 0) continue;
    const minutes = windows.reduce((acc, [start, end]) => {
      const [sh, sm] = start.split(":").map(Number);
      const [eh, em] = end.split(":").map(Number);
      return acc + (eh * 60 + em) - (sh * 60 + sm);
    }, 0);
    if (minutes > 0) dailyHours.push(minutes / 60);
  }
  if (dailyHours.length === 0) return fallback;

  const maxHours = Math.max(...dailyHours);
  const fb = Number(fallback);
  // Reuse stored value if it fits anywhere in the calendar.
  if (Number.isFinite(fb) && fb > 0) {
    if (dailyHours.some((h) => Math.abs(h - fb) < 0.01)) return fb;
    if (fb <= maxHours + 0.01) return fb;
  }
  // Otherwise pick the median of weekday hours — stable middle ground.
  const sorted = [...dailyHours].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Convert a duration from one unit to minutes using the calendar's hours_per_day.
 */
export function toMinutes(
  value: number,
  unit: "m" | "h" | "d" | "w",
  hoursPerDay: number
): number {
  switch (unit) {
    case "m": return value;
    case "h": return value * 60;
    case "d": return value * hoursPerDay * 60;
    case "w": return value * 5 * hoursPerDay * 60; // 5 working days per week
  }
}

/**
 * Convert minutes to a display unit.
 */
export function fromMinutes(
  minutes: number,
  unit: "m" | "h" | "d" | "w",
  hoursPerDay: number
): number {
  switch (unit) {
    case "m": return minutes;
    case "h": return minutes / 60;
    case "d": return minutes / (hoursPerDay * 60);
    case "w": return minutes / (5 * hoursPerDay * 60);
  }
}

// ── Snap helpers ───────────────────────────────────────────────

/**
 * Snap a date FORWARD to the START of the next working window.
 *
 * Unlike `snapToWorkingStart` (which leaves a mid-window time alone),
 * this always moves to a window boundary — so a task whose dependency
 * finishes at noon doesn't start mid-day and spill into tomorrow.
 *
 * Use this when you want a task to begin on a clean morning instead
 * of inheriting the predecessor's mid-window finish time.
 *
 * Rules:
 *   - If the date is BEFORE today's first window, snap to its start.
 *   - If the date is INSIDE a window (not exactly on its start), snap
 *     forward to the NEXT window's start (next window today, or
 *     tomorrow morning if no more windows today).
 *   - If the date is EXACTLY on a window's start, return as-is.
 *   - If the date is on a non-working day, advance to the next
 *     working day's first window start.
 */
export function snapForwardToWindowStart(
  date: Date,
  calendar: CalendarData
): Date {
  let current = new Date(date);
  const MAX = 365;

  for (let i = 0; i < MAX; i++) {
    const windows = getWorkingWindows(current, calendar);
    if (windows.length === 0) {
      current = nextDayStart(current);
      continue;
    }

    const currentMin = current.getHours() * 60 + current.getMinutes();

    for (const [winStart] of windows) {
      const ws = timeToMinutes(winStart);
      if (currentMin <= ws) {
        // At or before this window's start — snap to it.
        const result = new Date(current);
        result.setHours(Math.floor(ws / 60), ws % 60, 0, 0);
        return result;
      }
    }
    // We're past every window today — jump to next day's start.
    current = nextDayStart(current);
  }

  return current;
}

/**
 * Snap a date to the start of the next working window.
 * If already within a working window, returns as-is.
 */
export function snapToWorkingStart(date: Date, calendar: CalendarData): Date {
  let current = new Date(date);
  const MAX = 365; // safety

  for (let i = 0; i < MAX; i++) {
    const windows = getWorkingWindows(current, calendar);
    if (windows.length === 0) {
      current = nextDayStart(current);
      continue;
    }

    const currentMin = current.getHours() * 60 + current.getMinutes();

    for (const [winStart, winEnd] of windows) {
      const ws = timeToMinutes(winStart);
      const we = timeToMinutes(winEnd);
      if (currentMin < we) {
        if (currentMin < ws) {
          // Before this window starts — snap to window start
          const result = new Date(current);
          result.setHours(Math.floor(ws / 60), ws % 60, 0, 0);
          return result;
        }
        // Within this window
        return current;
      }
    }

    // Past all windows today
    current = nextDayStart(current);
  }

  return current;
}

/**
 * Snap a date to the end of the previous working window.
 * If already within a working window, returns as-is.
 * Used for MFO/FNET constraints where the constraint date must snap backward.
 */
export function snapToWorkingEnd(date: Date, calendar: CalendarData): Date {
  let current = new Date(date);
  const MAX = 365;

  for (let i = 0; i < MAX; i++) {
    const windows = getWorkingWindows(current, calendar);
    if (windows.length === 0) {
      current = prevDayEnd(current, calendar);
      continue;
    }

    const currentMin = current.getHours() * 60 + current.getMinutes();

    // Find the last window that starts before current time
    for (let w = windows.length - 1; w >= 0; w--) {
      const ws = timeToMinutes(windows[w][0]);
      const we = timeToMinutes(windows[w][1]);
      if (currentMin > ws) {
        if (currentMin > we) {
          const result = new Date(current);
          result.setHours(Math.floor(we / 60), we % 60, 0, 0);
          return result;
        }
        return current;
      }
    }

    current = prevDayEnd(current, calendar);
  }

  return current;
}

// ── Internal utilities ─────────────────────────────────────────

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function nextDayStart(d: Date): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  next.setHours(0, 0, 0, 0);
  return next;
}

function prevDayEnd(d: Date, calendar: CalendarData): Date {
  const prev = new Date(d);
  prev.setDate(prev.getDate() - 1);
  prev.setHours(23, 59, 0, 0);
  return prev;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
