// ═══════════════════════════════════════════════════════════════
// TIMESCALE — Date-to-pixel math for the Gantt chart
//
// Zoom levels, date range computation, tick mark generation.
// PURE functions — no DOM, no state.
// ═══════════════════════════════════════════════════════════════

import type { Calendar, TimescaleLevel, WorkWeek } from "@/types";

// ── Zoom configuration ────────────────────────────────────────

export interface ZoomConfig {
  pxPerDay: number;
  majorUnit: "month" | "quarter" | "year";
  minorUnit: "day" | "week" | "month";
  minorLabelFormat: "dayNum" | "dayShort" | "weekNum" | "monthShort";
  headerMajorHeight: number;
  headerMinorHeight: number;
}

export const ZOOM_CONFIGS: Record<TimescaleLevel, ZoomConfig> = {
  day: {
    pxPerDay: 38,
    majorUnit: "month",
    minorUnit: "day",
    minorLabelFormat: "dayNum",
    headerMajorHeight: 24,
    headerMinorHeight: 28,
  },
  week: {
    pxPerDay: 17,
    majorUnit: "month",
    minorUnit: "week",
    minorLabelFormat: "weekNum",
    headerMajorHeight: 24,
    headerMinorHeight: 24,
  },
  month: {
    pxPerDay: 4,
    majorUnit: "year",
    minorUnit: "month",
    minorLabelFormat: "monthShort",
    headerMajorHeight: 24,
    headerMinorHeight: 24,
  },
  quarter: {
    pxPerDay: 1.5,
    majorUnit: "year",
    minorUnit: "month",
    minorLabelFormat: "monthShort",
    headerMajorHeight: 24,
    headerMinorHeight: 24,
  },
};

export const TIMESCALE_HEADER_HEIGHT = 48; // major + minor

// ── Date-pixel conversion ─────────────────────────────────────

/** Convert a date to an X pixel position relative to refStart */
export function dateToX(date: Date, refStart: Date, pxPerDay: number): number {
  const diffMs = date.getTime() - refStart.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  return Math.round(diffDays * pxPerDay);
}

/** Convert an X pixel position back to a date */
export function xToDate(x: number, refStart: Date, pxPerDay: number): Date {
  const diffDays = x / pxPerDay;
  const ms = refStart.getTime() + diffDays * 1000 * 60 * 60 * 24;
  return new Date(ms);
}

// ── Date range computation ────────────────────────────────────

export interface GanttDateRange {
  /** Reference start date (left edge of Gantt) */
  refStart: Date;
  /** End date (right edge) */
  refEnd: Date;
  /** Total width in pixels */
  totalWidth: number;
}

/**
 * Compute the Gantt date range from project start and task dates.
 * Adds padding on both sides for visual breathing room.
 */
export function computeDateRange(
  projectStart: Date,
  tasks: { start_at: string | null; finish_at: string | null }[],
  pxPerDay: number
): GanttDateRange {
  let minDate = new Date(projectStart);
  let maxDate = new Date(projectStart);

  for (const t of tasks) {
    if (t.start_at) {
      const s = new Date(t.start_at);
      if (s < minDate) minDate = s;
      if (s > maxDate) maxDate = s;
    }
    if (t.finish_at) {
      const f = new Date(t.finish_at);
      if (f > maxDate) maxDate = f;
    }
  }

  // Keep a small lead-in so the first bars are visible without wasting the
  // first viewport on empty calendar space.
  const refStart = new Date(minDate);
  refStart.setDate(refStart.getDate() - 3);
  refStart.setHours(0, 0, 0, 0);

  const refEnd = new Date(maxDate);
  refEnd.setDate(refEnd.getDate() + 30);
  refEnd.setHours(23, 59, 59, 999);

  // Ensure minimum 90 days range
  const minRange = 90 * 24 * 60 * 60 * 1000;
  if (refEnd.getTime() - refStart.getTime() < minRange) {
    refEnd.setTime(refStart.getTime() + minRange);
  }

  const totalWidth = dateToX(refEnd, refStart, pxPerDay);

  return { refStart, refEnd, totalWidth };
}

// ── Tick generation ───────────────────────────────────────────

export interface MajorTick {
  date: Date;
  label: string;
  x: number;
  width: number;
}

export interface MinorTick {
  date: Date;
  label: string;
  x: number;
  width: number;
  isWeekend: boolean;
}

/**
 * Generate major header ticks (months, quarters, years).
 */
export function generateMajorTicks(
  range: GanttDateRange,
  config: ZoomConfig
): MajorTick[] {
  const ticks: MajorTick[] = [];
  const { refStart, refEnd } = range;
  const { pxPerDay, majorUnit } = config;

  const MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const MONTH_SHORT = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  let current = new Date(refStart);

  if (majorUnit === "month") {
    current = new Date(current.getFullYear(), current.getMonth(), 1);
    while (current < refEnd) {
      const next = new Date(current.getFullYear(), current.getMonth() + 1, 1);
      const x = dateToX(current, refStart, pxPerDay);
      const nextX = dateToX(next, refStart, pxPerDay);
      ticks.push({
        date: new Date(current),
        label: `${MONTH_NAMES[current.getMonth()]} ${current.getFullYear()}`,
        x: Math.max(0, x),
        width: nextX - Math.max(0, x),
      });
      current = next;
    }
  } else if (majorUnit === "quarter") {
    const qStart = Math.floor(current.getMonth() / 3) * 3;
    current = new Date(current.getFullYear(), qStart, 1);
    while (current < refEnd) {
      const next = new Date(current.getFullYear(), current.getMonth() + 3, 1);
      const x = dateToX(current, refStart, pxPerDay);
      const nextX = dateToX(next, refStart, pxPerDay);
      const q = Math.floor(current.getMonth() / 3) + 1;
      ticks.push({
        date: new Date(current),
        label: `Q${q} ${current.getFullYear()}`,
        x: Math.max(0, x),
        width: nextX - Math.max(0, x),
      });
      current = next;
    }
  } else {
    // year
    current = new Date(current.getFullYear(), 0, 1);
    while (current < refEnd) {
      const next = new Date(current.getFullYear() + 1, 0, 1);
      const x = dateToX(current, refStart, pxPerDay);
      const nextX = dateToX(next, refStart, pxPerDay);
      ticks.push({
        date: new Date(current),
        label: `${current.getFullYear()}`,
        x: Math.max(0, x),
        width: nextX - Math.max(0, x),
      });
      current = next;
    }
  }

  return ticks;
}

/**
 * Generate minor header ticks (days, weeks, months).
 *
 * `calendar` is optional — when supplied, the day-level minor ticks shade
 * non-working days according to the calendar's workweek (so e.g. enabling
 * Saturday in the calendar will un-shade Saturday columns in the header).
 * Without a calendar, falls back to the legacy Sat/Sun-only shading.
 */
export function generateMinorTicks(
  range: GanttDateRange,
  config: ZoomConfig,
  calendar?: Pick<Calendar, "workweek" | "holidays" | "exceptions" | "allow_weekend_work"> | null
): MinorTick[] {
  const ticks: MinorTick[] = [];
  const { refStart, refEnd } = range;
  const { pxPerDay, minorUnit } = config;

  const MONTH_SHORT = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const DAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

  if (minorUnit === "day") {
    let current = new Date(refStart);
    current.setHours(0, 0, 0, 0);
    while (current < refEnd) {
      const next = new Date(current);
      next.setDate(next.getDate() + 1);
      const x = dateToX(current, refStart, pxPerDay);
      const dow = current.getDay();
      // When a calendar is provided, defer the "is this a non-working
      // day" decision to the same logic the body shading uses, so the
      // header reconfigures whenever the user toggles Sat / Sun on or
      // off in the Calendar Manager. This keeps header and body in sync
      // — previously the header was hard-coded to dow === 0 || 6.
      const isWeekend = calendar
        ? getNonWorkingReason(current, calendar) !== null
        : dow === 0 || dow === 6;
      ticks.push({
        date: new Date(current),
        label: `${DAY_SHORT[dow]}\n${current.getDate()}`,
        x,
        width: pxPerDay,
        isWeekend,
      });
      current = next;
    }
  } else if (minorUnit === "week") {
    // Start from the Monday of the first visible week
    let current = new Date(refStart);
    current.setHours(0, 0, 0, 0);
    const dow = current.getDay();
    const daysToMonday = dow === 0 ? -6 : 1 - dow;
    current.setDate(current.getDate() + daysToMonday);

    while (current < refEnd) {
      const next = new Date(current);
      next.setDate(next.getDate() + 7);
      const x = dateToX(current, refStart, pxPerDay);
      const nextX = dateToX(next, refStart, pxPerDay);
      ticks.push({
        date: new Date(current),
        label: `${MONTH_SHORT[current.getMonth()]} ${current.getDate()}`,
        x: Math.max(0, x),
        width: nextX - Math.max(0, x),
        isWeekend: false,
      });
      current = next;
    }
  } else {
    // month
    let current = new Date(refStart.getFullYear(), refStart.getMonth(), 1);
    while (current < refEnd) {
      const next = new Date(current.getFullYear(), current.getMonth() + 1, 1);
      const x = dateToX(current, refStart, pxPerDay);
      const nextX = dateToX(next, refStart, pxPerDay);
      ticks.push({
        date: new Date(current),
        label: MONTH_SHORT[current.getMonth()],
        x: Math.max(0, x),
        width: nextX - Math.max(0, x),
        isWeekend: false,
      });
      current = next;
    }
  }

  return ticks;
}

// ── Weekend columns for background shading ────────────────────

export interface NonWorkingColumn {
  x: number;
  width: number;
  reason: "weekend" | "holiday" | "exception";
}

/**
 * Generate non-working column positions for background shading.
 */
export function generateNonWorkingColumns(
  range: GanttDateRange,
  pxPerDay: number,
  calendar?: Pick<Calendar, "workweek" | "holidays" | "exceptions" | "allow_weekend_work"> | null
): NonWorkingColumn[] {
  const columns: NonWorkingColumn[] = [];
  let current = new Date(range.refStart);
  current.setHours(0, 0, 0, 0);

  while (current < range.refEnd) {
    const reason = getNonWorkingReason(current, calendar);
    if (reason) {
      columns.push({
        x: dateToX(current, range.refStart, pxPerDay),
        width: pxPerDay,
        reason,
      });
    }
    current.setDate(current.getDate() + 1);
  }

  return columns;
}

export const generateWeekendColumns = generateNonWorkingColumns;

export function getNonWorkingReason(
  date: Date,
  calendar?: Pick<Calendar, "workweek" | "holidays" | "exceptions" | "allow_weekend_work"> | null
): NonWorkingColumn["reason"] | null {
  const isoDate = toISODate(date);

  const exception = calendar?.exceptions?.find((e) => e.date === isoDate);
  if (exception) {
    return exception.is_working ? null : "exception";
  }

  if (calendar?.holidays?.some((h) => h.date === isoDate)) {
    return "holiday";
  }

  const workweek = calendar?.workweek;
  if (workweek) {
    const windows = workweek[getDayKey(date)];
    if (windows && windows.length > 0) return null;

    // If weekend day with no windows but allow_weekend_work is on,
    // treat as working (fall back to Monday pattern)
    const dow = date.getDay();
    if ((dow === 0 || dow === 6) && calendar.allow_weekend_work) {
      const monWindows = workweek.mon;
      if (monWindows && monWindows.length > 0) return null;
    }

    return "weekend";
  }

  const dow = date.getDay();
  return dow === 0 || dow === 6 ? "weekend" : null;
}

function getDayKey(date: Date): keyof WorkWeek {
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][date.getDay()] as keyof WorkWeek;
}

function toISODate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
