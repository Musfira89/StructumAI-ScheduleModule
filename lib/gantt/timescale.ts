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

// POLISH: bumped header heights so the day-cell content (day name +
// day number + transparent work-hours pill) has room to breathe.
// Previously the minor row was 28px and the pill rendered on top of
// the day number; now the minor row is 36px so all three layers read
// cleanly. All zoom levels use the same 24/36 split so the timescale
// header is a consistent height regardless of zoom.
export const ZOOM_CONFIGS: Record<TimescaleLevel, ZoomConfig> = {
  day: {
    pxPerDay: 38,
    majorUnit: "month",
    minorUnit: "day",
    minorLabelFormat: "dayNum",
    headerMajorHeight: 24,
    headerMinorHeight: 36,
  },
  week: {
    pxPerDay: 17,
    majorUnit: "month",
    minorUnit: "week",
    minorLabelFormat: "weekNum",
    headerMajorHeight: 24,
    headerMinorHeight: 36,
  },
  month: {
    pxPerDay: 4,
    majorUnit: "year",
    minorUnit: "month",
    minorLabelFormat: "monthShort",
    headerMajorHeight: 24,
    headerMinorHeight: 36,
  },
  quarter: {
    pxPerDay: 1.5,
    majorUnit: "year",
    minorUnit: "month",
    minorLabelFormat: "monthShort",
    headerMajorHeight: 24,
    headerMinorHeight: 36,
  },
};

export const TIMESCALE_HEADER_HEIGHT = 60; // major (24) + minor (36)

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
 * Adds zoom-aware padding — minimal lead-in so the chart starts near the first
 * real task, and a short trailing buffer that scales with the zoom level.
 */
export function computeDateRange(
  projectStart: Date,
  tasks: { start_at: string | null; finish_at: string | null }[],
  pxPerDay: number
): GanttDateRange {
  const datedPoints: Date[] = [];
  for (const t of tasks) {
    if (t.start_at) datedPoints.push(new Date(t.start_at));
    if (t.finish_at) datedPoints.push(new Date(t.finish_at));
  }

  let minDate =
    datedPoints.length > 0
      ? new Date(
          Math.min(...datedPoints.map((date) => date.getTime()))
        )
      : new Date(projectStart);
  let maxDate =
    datedPoints.length > 0
      ? new Date(
          Math.max(...datedPoints.map((date) => date.getTime()))
        )
      : new Date(projectStart);

  // Zoom-aware padding: the more zoomed out, the less empty space matters.
  // For month / quarter views we keep the left edge tight to the first
  // relevant month/quarter, but extend the right edge to the end of that
  // calendar year so the later months remain visible in the strategic views
  // and their matching report exports.
  let leadInDays: number;
  let trailingDays: number;
  let minRangeDays: number;
  const isMonthView = pxPerDay >= 3 && pxPerDay < 12;
  const isQuarterView = pxPerDay < 3;

  if (isMonthView || isQuarterView) {
    const refStart = new Date(minDate);
    if (isQuarterView) {
      const quarterStartMonth = Math.floor(refStart.getMonth() / 3) * 3;
      refStart.setMonth(quarterStartMonth, 1);
    } else {
      refStart.setDate(1);
    }
    refStart.setHours(0, 0, 0, 0);

    const refEnd = new Date(maxDate.getFullYear(), 11, 31, 23, 59, 59, 999);
    const totalWidth = dateToX(refEnd, refStart, pxPerDay);

    return { refStart, refEnd, totalWidth };
  }

  if (pxPerDay >= 30) {
    // Day view — show ~3 days of context BEFORE the first task so the
    // very first bar isn't flush against the left edge of the Gantt
    // (per client feedback — the lead-in gives a sense of "what came
    // before"). Trailing buffer left at 3 days so the chart doesn't
    // run off the right edge either.
    leadInDays = 3;
    trailingDays = 3;
    minRangeDays = 10;
  } else if (pxPerDay >= 12) {
    // Week view
    leadInDays = 1;
    trailingDays = 5;
    minRangeDays = 21;
  } else if (pxPerDay >= 3) {
    // Month view
    leadInDays = 2;
    trailingDays = 14;
    minRangeDays = 60;
  } else {
    // Quarter/year view — slightly more breathing room
    leadInDays = 2;
    trailingDays = 21;
    minRangeDays = 90;
  }

  // One day lead-in so the very first bar edge isn't flush against the left.
  const refStart = new Date(minDate);
  refStart.setDate(refStart.getDate() - leadInDays);
  refStart.setHours(0, 0, 0, 0);

  const refEnd = new Date(maxDate);
  refEnd.setDate(refEnd.getDate() + trailingDays);
  refEnd.setHours(23, 59, 59, 999);

  // Enforce a minimum visible range so the chart never looks collapsed.
  const minRangeMs = minRangeDays * 24 * 60 * 60 * 1000;
  if (refEnd.getTime() - refStart.getTime() < minRangeMs) {
    refEnd.setTime(refStart.getTime() + minRangeMs);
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
 *
 * Contiguous non-working days of the same reason are merged into a single
 * rectangle. This is critical for small pxPerDay values (PDF / zoomed-out
 * views) where individual per-day columns would render as hairlines and
 * bleed into adjacent working-day cells due to sub-pixel rounding.
 *
 * Width is derived from dateToX(dayAfterBlock) − dateToX(blockStart) so
 * the rectangle spans exactly the same pixels that the timescale header
 * allocated to those day cells — guaranteeing header/body alignment at
 * any zoom level, including the PDF report.
 */
export function generateNonWorkingColumns(
  range: GanttDateRange,
  pxPerDay: number,
  calendar?: Pick<Calendar, "workweek" | "holidays" | "exceptions" | "allow_weekend_work"> | null
): NonWorkingColumn[] {
  const columns: NonWorkingColumn[] = [];
  let current = new Date(range.refStart);
  current.setHours(0, 0, 0, 0);

  // Walk every day in the range, grouping consecutive non-working days of
  // the same type into a single merged rectangle.
  let blockStart: Date | null = null;
  let blockReason: NonWorkingColumn["reason"] | null = null;

  const flushBlock = (endDate: Date) => {
    if (!blockStart || !blockReason) return;
    const x = dateToX(blockStart, range.refStart, pxPerDay);
    const xEnd = dateToX(endDate, range.refStart, pxPerDay);
    const width = xEnd - x;
    if (width > 0) {
      columns.push({ x, width, reason: blockReason });
    }
    blockStart = null;
    blockReason = null;
  };

  // Iterate one day past refEnd so we can flush the final open block.
  const sentinel = new Date(range.refEnd);
  sentinel.setDate(sentinel.getDate() + 1);
  sentinel.setHours(0, 0, 0, 0);

  while (current <= sentinel) {
    const atEnd = current >= range.refEnd;
    const reason = atEnd ? null : getNonWorkingReason(current, calendar);

    if (reason && reason === blockReason) {
      // Continue the current block — just advance the day.
    } else {
      // Close the previous block (if any) at today's boundary.
      flushBlock(current);

      if (reason) {
        // Start a new block from today.
        blockStart = new Date(current);
        blockReason = reason;
      }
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

    // Legacy/global weekend flag: only fall back to Monday's pattern when
    // BOTH weekend days are otherwise empty. This keeps the newer
    // Saturday/Sunday-specific controls behaving independently.
    const dow = date.getDay();
    const hasExplicitWeekendPattern =
      (workweek.sat?.length ?? 0) > 0 || (workweek.sun?.length ?? 0) > 0;
    if (
      (dow === 0 || dow === 6) &&
      calendar.allow_weekend_work &&
      !hasExplicitWeekendPattern
    ) {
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
