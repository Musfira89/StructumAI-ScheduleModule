// ═══════════════════════════════════════════════════════════════════════
// PDF EXPORT — server-side, vector quality.
//
// Generates a real PDF (selectable text, vector graphics) using pdfkit.
// Lays out a task table on the left and a Gantt chart on the right,
// auto-paginates when tasks overflow, and repeats the header + timeline
// on every page. Dates are computed server-side from the same
// `start_at` / `finish_at` fields the on-screen Gantt uses, so the
// printed output matches the screen exactly.
// ═══════════════════════════════════════════════════════════════════════

import PDFDocument from "pdfkit";
import type { Calendar, Dependency, Schedule, Task, TimescaleLevel } from "@/types";
import { computeWbs } from "@/lib/grid-helpers";
import { getNonWorkingReason } from "@/lib/gantt/timescale";
import {
  getWorkingWindows,
  isWorkingDay,
  type CalendarData,
} from "@/lib/scheduling/calendar-resolver";

// ── Layout constants (in PDF points; 72 pt = 1 inch) ──────────────────
const PAGE = { width: 1190, height: 842 }; // A3 landscape — wide enough for ~3 months of week-zoom timeline
const MARGIN = { top: 14, right: 14, bottom: 14, left: 14 };

const HEADER_HEIGHT = 52;       // tall enough for clean two-row header
const HEADER_GAP = 6;           // tight gap between header strip and timescale
const FOOTER_HEIGHT = 18;
const TIMESCALE_MAJOR_HEIGHT = 24;
const TIMESCALE_MINOR_HEIGHT = 22;
const TIMESCALE_HEIGHT = TIMESCALE_MAJOR_HEIGHT + TIMESCALE_MINOR_HEIGHT;
const ROW_HEIGHT = 30;          // comfortable row stride — bars are clearly visible
const BAR_HEIGHT = 18;          // proportional to row height
const BAR_PAD = (ROW_HEIGHT - BAR_HEIGHT) / 2;

// Task table columns (left side).
// Widths sized for content readability — long names like "Signed and sealed drawings"
// must fit comfortably even when indented at outline level 2 (16px indent).
const TABLE_COLS = [
  { key: "id",   label: "ID",        width: 36,  align: "right" as const },
  { key: "wbs",  label: "WBS",       width: 56,  align: "left"  as const },
  { key: "name", label: "Task Name", width: 288, align: "left"  as const },
];

const TABLE_WIDTH = TABLE_COLS.reduce((sum, c) => sum + c.width, 0);

// Colors — dark mode (default). Mirrors globals.css :root variables so the
// PDF matches the on-screen workspace.
const DARK_COLOR = {
  pageBg:      "#1E1E22",
  panelBg:     "#252528",
  rowBg:       "#1E1E22",
  rowAlt:      "#23232A",
  rowSelected: "#2A3F40",
  text:        "#D4D4D8",
  textMuted:   "#8A8A93",
  textBright:  "#F4F4F5",
  border:      "#2F2F36",
  borderStrong:"#3F3F46",
  bar:         "#2DBDB6",
  inspection:  "#F59E0B",
  barProgress: "#0D4D4D",
  barLabel:    "#FFFFFF",
  summary:     "#0D4D4D",
  critical:    "#F56565",
  milestone:   "#ECC94B",
  weekend:     "#16161A",
  holiday:     "#3D1A1A",
  today:       "#ED8936",
  headerBg:    "#0F0F12",
  headerText:  "#F4F4F5",
  timescaleBg: "#1A1A20",
  timescaleAlt:"#15151A",
  // Font faces — bold on dark bg reads well; light mode uses regular weight
  // for a modern, airy look (bold on white feels heavy and dated).
  labelFont:   "Helvetica-Bold",
  tableFont:   "Helvetica-Bold",
};

// Colors — light mode. Mirrors globals.css [data-theme="light"] variables.
// Critical red is DC2626 (WCAG AA on white). Bars on white need a darker
// label so we flip barLabel to near-black.
// text / textBright are intentionally softer than pure black so bold
// headings and table text don't look heavy on a white page.
const LIGHT_COLOR = {
  pageBg:      "#FFFFFF",
  panelBg:     "#F0F2F5",
  rowBg:       "#FFFFFF",
  rowAlt:      "#F7FAFB",
  rowSelected: "#D9F2F1",
  text:        "#000000",
  textMuted:   "#000000",
  textBright:  "#000000",
  border:      "#E2E8F0",
  borderStrong:"#CBD5E0",
  bar:         "#2DBDB6",
  inspection:  "#D97706",
  barProgress: "#1A8A85",
  barLabel:    "#000000",
  summary:     "#1A8A85",
  critical:    "#DC2626",
  milestone:   "#D97706",
  weekend:     "#F0F2F5",
  holiday:     "#FEE2E2",
  today:       "#D97706",
  headerBg:    "#EDF2F7",
  headerText:  "#000000",
  timescaleBg: "#F8F9FA",
  timescaleAlt:"#EDF2F7",
  // Regular weight on white — bold on white looks heavy and dated.
  labelFont:   "Helvetica",
  tableFont:   "Helvetica",
};

// Active palette — swapped by renderSchedulePdf based on lightMode flag.
let COLOR = DARK_COLOR;

// ── Helpers ───────────────────────────────────────────────────────────

const MONTHS_SHORT = [
  "Jan","Feb","Mar","Apr","May","Jun",
  "Jul","Aug","Sep","Oct","Nov","Dec",
];
const DAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function fmtShortDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function fmtDuration(minutes: number, hpd: number): string {
  if (!minutes || minutes <= 0) return "0d";
  const days = minutes / (hpd * 60);
  if (Number.isInteger(days)) return `${days}d`;
  if (days >= 1) return `${days.toFixed(1)}d`;
  const hours = minutes / 60;
  if (Number.isInteger(hours)) return `${hours}h`;
  return `${hours.toFixed(1)}h`;
}

interface DateRange {
  refStart: Date;
  refEnd: Date;
  pxPerDay: number;
  totalDays: number;
}

function computeRange(
  tasks: Task[],
  scheduleStart: string,
  ganttWidth: number,
  timescale?: TimescaleLevel | null
): DateRange {
  let min = new Date(scheduleStart);
  let max = new Date(scheduleStart);
  for (const t of tasks) {
    if (t.start_at) {
      const d = new Date(t.start_at);
      if (d < min) min = d;
    }
    if (t.finish_at) {
      const d = new Date(t.finish_at);
      if (d > max) max = d;
    }
  }
  const refStart = new Date(min);
  refStart.setDate(refStart.getDate() - 1);
  refStart.setHours(0, 0, 0, 0);
  const refEnd = new Date(max);
  refEnd.setDate(refEnd.getDate() + 5);
  refEnd.setHours(23, 59, 59, 999);
  const totalDays = Math.max(
    14,
    Math.ceil((refEnd.getTime() - refStart.getTime()) / (1000 * 60 * 60 * 24))
  );

  // Use the same pxPerDay as the web Gantt for the requested timescale.
  // This keeps bar widths and week-column widths identical between screen and PDF.
  // Fall back to "fit the full range" only when the range is too wide to fit at
  // the target density (e.g. a very long project at Day zoom).
  const WEB_PX_PER_DAY: Record<string, number> = {
    day:     38,
    week:    17,
    month:    4,
    quarter:  1.5,
  };
  const targetPxPerDay = timescale ? (WEB_PX_PER_DAY[timescale] ?? null) : null;
  const pxPerDay =
    targetPxPerDay !== null && totalDays * targetPxPerDay <= ganttWidth
      ? targetPxPerDay           // ← identical to web, timeline columns match exactly
      : ganttWidth / totalDays;  // ← fallback: fit everything on one page

  return { refStart, refEnd, pxPerDay, totalDays };
}

function dayOffset(date: Date, refStart: Date): number {
  return (date.getTime() - refStart.getTime()) / (1000 * 60 * 60 * 24);
}

function isWeekend(date: Date): boolean {
  const dow = date.getDay();
  return dow === 0 || dow === 6;
}

function isHolidayLike(
  date: Date,
  calendar: Pick<Calendar, "holidays" | "exceptions"> | null | undefined
): boolean {
  if (!calendar) return false;
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  if (calendar.holidays?.some((h) => h.date === iso)) return true;
  const exc = calendar.exceptions?.find((e) => e.date === iso);
  return Boolean(exc && !exc.is_working);
}

// Build the visible flat row order, honoring the user's outline hierarchy
// and skipping archived tasks.
function buildFlatRows(tasks: Task[]): Task[] {
  const sorted = [...tasks]
    .filter((t) => !t.archived_at)
    .sort((a, b) => a.sort_order - b.sort_order);
  return sorted;
}

function toCalendarData(calendar: Calendar | null | undefined): CalendarData | null {
  if (!calendar) return null;
  return {
    workweek: calendar.workweek,
    holidays: calendar.holidays,
    exceptions: calendar.exceptions,
    hours_per_day: calendar.hours_per_day,
    timezone: calendar.timezone,
    allow_weekend_work: calendar.allow_weekend_work,
  };
}

function resolveTaskCalendarForPdf(
  task: Task,
  defaultCalendar: Calendar | null,
  calendarsById: Map<string, Calendar>
): CalendarData | null {
  const baseCalendar = task.calendar_id
    ? calendarsById.get(task.calendar_id) ?? defaultCalendar
    : defaultCalendar;
  const base = toCalendarData(baseCalendar);
  if (!base) return null;

  const overrideSat =
    Boolean(task.sat_work_override) || Boolean(task.weekend_work_override);
  const overrideSun =
    Boolean(task.sun_work_override) || Boolean(task.weekend_work_override);

  if (!overrideSat && !overrideSun) return base;

  const monWindows = base.workweek.mon ?? [];
  return {
    ...base,
    allow_weekend_work:
      Boolean(base.allow_weekend_work) || Boolean(task.weekend_work_override),
    workweek: {
      ...base.workweek,
      sat:
        overrideSat && (base.workweek.sat?.length ?? 0) === 0
          ? monWindows
          : base.workweek.sat,
      sun:
        overrideSun && (base.workweek.sun?.length ?? 0) === 0
          ? monWindows
          : base.workweek.sun,
    },
  };
}

function isTaskWorkingDayPdf(
  date: Date,
  task: Task,
  defaultCalendar: Calendar | null,
  calendarsById: Map<string, Calendar>
): boolean {
  const resolved = resolveTaskCalendarForPdf(task, defaultCalendar, calendarsById);
  if (resolved) return isWorkingDay(date, resolved);

  const dow = date.getDay();
  if (dow === 6) {
    return Boolean(task.sat_work_override) || Boolean(task.weekend_work_override);
  }
  if (dow === 0) {
    return Boolean(task.sun_work_override) || Boolean(task.weekend_work_override);
  }
  return true;
}

function buildPdfBarSegments(
  task: Task,
  startDate: Date,
  finishDate: Date,
  range: DateRange,
  defaultCalendar: Calendar | null,
  calendarsById: Map<string, Calendar>
): Array<{ relX: number; w: number; isWorking: boolean }> {
  const MS_PER_DAY = 86_400_000;
  const startMs = startDate.getTime();
  const finishMs = finishDate.getTime();
  if (finishMs <= startMs) {
    return [{ relX: 0, w: 1, isWorking: true }];
  }

  const resolvedCalendar = resolveTaskCalendarForPdf(
    task,
    defaultCalendar,
    calendarsById
  );
  if (!resolvedCalendar) {
    return [
      {
        relX: 0,
        w: Math.max(((finishMs - startMs) / MS_PER_DAY) * range.pxPerDay, 1),
        isWorking: true,
      },
    ];
  }

  const workingIntervals: Array<{ start: number; end: number }> = [];
  const cursor = new Date(startDate);
  cursor.setHours(0, 0, 0, 0);
  const endDay = new Date(finishDate);
  endDay.setHours(0, 0, 0, 0);

  while (cursor <= endDay) {
    const windows = getWorkingWindows(cursor, resolvedCalendar);
    for (const [winStart, winEnd] of windows) {
      const [startHour, startMinute] = winStart.split(":").map(Number);
      const [endHour, endMinute] = winEnd.split(":").map(Number);
      const windowStart = new Date(cursor);
      windowStart.setHours(startHour, startMinute, 0, 0);
      const windowEnd = new Date(cursor);
      windowEnd.setHours(endHour, endMinute, 0, 0);

      const effectiveStart = Math.max(startMs, windowStart.getTime());
      const effectiveEnd = Math.min(finishMs, windowEnd.getTime());
      if (effectiveEnd > effectiveStart) {
        workingIntervals.push({ start: effectiveStart, end: effectiveEnd });
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  if (workingIntervals.length === 0) {
    return [
      {
        relX: 0,
        w: Math.max(((finishMs - startMs) / MS_PER_DAY) * range.pxPerDay, 1),
        isWorking: false,
      },
    ];
  }

  workingIntervals.sort((a, b) => a.start - b.start);

  const segments: Array<{ relX: number; w: number; isWorking: boolean }> = [];
  let segmentCursor = startMs;

  for (const interval of workingIntervals) {
    if (interval.start > segmentCursor) {
      segments.push({
        relX: ((segmentCursor - startMs) / MS_PER_DAY) * range.pxPerDay,
        w: Math.max(
          ((interval.start - segmentCursor) / MS_PER_DAY) * range.pxPerDay,
          0.75
        ),
        isWorking: false,
      });
    }

    segments.push({
      relX: ((interval.start - startMs) / MS_PER_DAY) * range.pxPerDay,
      w: Math.max(
        ((interval.end - interval.start) / MS_PER_DAY) * range.pxPerDay,
        1
      ),
      isWorking: true,
    });
    segmentCursor = Math.max(segmentCursor, interval.end);
  }

  if (segmentCursor < finishMs) {
    segments.push({
      relX: ((segmentCursor - startMs) / MS_PER_DAY) * range.pxPerDay,
      w: Math.max(
        ((finishMs - segmentCursor) / MS_PER_DAY) * range.pxPerDay,
        0.75
      ),
      isWorking: false,
    });
  }

  return segments;
}

function fitSingleLine(
  doc: PDFKit.PDFDocument,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 4) return "";
  if (doc.widthOfString(text) <= maxWidth) return text;

  const ellipsis = "…";
  const ellipsisWidth = doc.widthOfString(ellipsis);
  if (ellipsisWidth >= maxWidth) return ellipsis;

  let low = 0;
  let high = text.length;
  let best = "";
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = `${text.slice(0, mid).trimEnd()}${ellipsis}`;
    if (doc.widthOfString(candidate) <= maxWidth) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best || ellipsis;
}

function drawChevronDown(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  color: string
) {
  doc
    .save()
    .strokeColor(color)
    .lineWidth(1.4)
    .moveTo(x, y)
    .lineTo(x + 4, y + 4)
    .lineTo(x + 8, y)
    .stroke()
    .restore();
}

function drawDiamondGlyph(
  doc: PDFKit.PDFDocument,
  cx: number,
  cy: number,
  color: string,
  size = 4.5
) {
  doc
    .save()
    .moveTo(cx, cy - size)
    .lineTo(cx + size, cy)
    .lineTo(cx, cy + size)
    .lineTo(cx - size, cy)
    .closePath()
    .fillColor(color)
    .fill()
    .restore();
}

function drawInspectionGlyph(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  color: string
) {
  doc.save();
  doc.strokeColor(color).lineWidth(1);
  doc.circle(x + 3.2, y + 3.2, 2.4).stroke();
  doc
    .moveTo(x + 5.1, y + 5.1)
    .lineTo(x + 8, y + 8)
    .stroke();
  doc.restore();
}

function getTimelineTitle(
  range: DateRange,
  requestedTimescale?: TimescaleLevel | null,
  isDetailPage = false
): "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "QUATERLY" {
  if (isDetailPage) return "DAILY";

  if (requestedTimescale === "day") return "DAILY";
  if (requestedTimescale === "week") return "WEEKLY";
  if (requestedTimescale === "month") return "MONTHLY";
  if (requestedTimescale === "quarter") return "QUATERLY";

  if (range.pxPerDay <= 1.35 || range.totalDays >= 900) return "YEARLY";
  if (range.pxPerDay <= 3 || range.totalDays >= 300) return "QUATERLY";
  if (range.pxPerDay <= 9 || range.totalDays >= 90) return "MONTHLY";
  if (range.pxPerDay <= 21 || range.totalDays >= 30) return "WEEKLY";
  return "DAILY";
}

// ── PDF generation ────────────────────────────────────────────────────

export interface SchedulePdfInput {
  schedule: Schedule;
  tasks: Task[];
  dependencies: Dependency[];
  calendar?: Calendar | null;
  calendars?: Calendar[] | null;
  hoursPerDay: number;
  selectedTaskUids?: string[] | null;
  /** When false, every bar renders teal regardless of `is_critical`.
   * Mirrors the on-screen Critical Path toggle so a user who has the
   * overlay off doesn't get a "surprise red" report. */
  showCriticalPath?: boolean;
  /** When true, generates a white-background report that matches the
   * web UI's light mode. Defaults to false (dark mode). */
  lightMode?: boolean;
  /** Whether to append detailed continuation pages after the overview. */
  detailPages?: boolean;
  /** Active on-screen timeline mode so the report title matches the view. */
  timescale?: TimescaleLevel | null;
}

/**
 * Render the schedule to a PDF and resolve to a Buffer ready to upload.
 * Pass lightMode: true to generate a white-background report matching the
 * web UI's light theme (e.g. when the user has light mode active).
 */
export async function renderSchedulePdf(input: SchedulePdfInput): Promise<Buffer> {
  // Switch the module-level COLOR palette before any drawing functions run.
  COLOR = input.lightMode ? LIGHT_COLOR : DARK_COLOR;

  const allRows = buildFlatRows(input.tasks);
  const filterSet = input.selectedTaskUids?.length
    ? new Set(input.selectedTaskUids)
    : null;
  const rows = filterSet ? allRows.filter((t) => filterSet.has(t.task_uid)) : allRows;
  const isSubsetExport =
    Boolean(filterSet && filterSet.size > 0 && filterSet.size < allRows.length);
  const calendarList = input.calendars ?? (input.calendar ? [input.calendar] : []);
  const calendarsById = new Map(calendarList.map((calendar) => [calendar.id, calendar]));
  const defaultCalendar =
    input.calendar ??
    (input.schedule.default_calendar_id
      ? calendarsById.get(input.schedule.default_calendar_id) ?? null
      : null);

  const doc = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margin: 0,
    info: {
      Title: input.schedule.name,
      Author: "Structum Scheduling",
      Creator: "Structum Scheduling",
      Subject: `Schedule report — ${input.schedule.name}`,
      CreationDate: new Date(),
    },
    autoFirstPage: true,
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk as Buffer));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  // ── Shared layout constants ───────────────────────────────────
  const contentLeft   = MARGIN.left;
  const contentTop    = MARGIN.top;
  const contentRight  = PAGE.width - MARGIN.right;
  const contentBottom = PAGE.height - MARGIN.bottom;

  const tableLeft  = contentLeft;
  const tableRight = tableLeft + TABLE_WIDTH;
  const ganttLeft  = tableRight;
  const ganttRight = contentRight;
  const ganttWidth = ganttRight - ganttLeft;

  const headerBottom    = contentTop + HEADER_HEIGHT;
  const timescaleTop    = headerBottom + HEADER_GAP;
  const timescaleBottom = timescaleTop + TIMESCALE_HEIGHT;
  const rowsTop         = timescaleBottom;
  const rowsBottomMax   = contentBottom - FOOTER_HEIGHT;
  const rowsPerPage     = Math.max(1, Math.floor((rowsBottomMax - rowsTop) / ROW_HEIGHT));

  // ── Full-project overview range (used for page 1) ─────────────
  const fullRange = computeRange(rows, input.schedule.project_start_date, ganttWidth, input.timescale);

  // ── Day-by-day slice pages ────────────────────────────────────
  // Each slice page covers DAYS_PER_SLICE calendar days of the full
  // project timeline. We use 7 — one calendar week per page — so the
  // detail pages truly read as a "day-by-day view of the whole
  // project" (client requirement). At a 7-day slice over an A3-wide
  // gantt, each day gets ~120 pt of horizontal space, more than
  // enough to show day labels, weekend shading, and bar progress.
  const DAYS_PER_SLICE = 7;
  const totalProjectDays = fullRange.totalDays;
  const sliceCount = input.detailPages && !isSubsetExport && rows.length >= 20
    ? Math.ceil(totalProjectDays / DAYS_PER_SLICE)
    : 0;

  // Pixel-per-day for the zoomed slice pages (fills ganttWidth with DAYS_PER_SLICE days)
  const slicePxPerDay = ganttWidth / DAYS_PER_SLICE;

  // Total page count: overview pages + every time-slice rendered across the
  // full task list. Slice pages intentionally keep the whole project row
  // order so each subsequent page is a horizontal continuation, not a
  // filtered subset that drops inactive tasks.
  const overviewPageCount = Math.max(1, Math.ceil(rows.length / rowsPerPage));
  const slicePageCount = Math.max(1, Math.ceil(rows.length / rowsPerPage));
  const totalPages = overviewPageCount + sliceCount * slicePageCount;

  // ── Helper: render one full page layout ──────────────────────
  function renderPage(
    pageIdx: number,         // 0-based global index
    displayPage: number,     // 1-based display number
    pageRows: Task[],
    range: DateRange,
    timelineTitle: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "QUATERLY",
    timescaleMode: TimescaleLevel | null,
    pageTitle?: string       // optional subtitle for slice pages
  ) {
    if (pageIdx > 0) doc.addPage({ size: [PAGE.width, PAGE.height], margin: 0 });
    doc.rect(0, 0, PAGE.width, PAGE.height).fill(COLOR.pageBg);

    const contentBottomY = rowsTop + pageRows.length * ROW_HEIGHT;

    drawHeader(
      doc,
      input.schedule,
      displayPage,
      totalPages,
      contentLeft,
      contentTop,
      contentRight,
      timelineTitle,
      pageTitle
    );
    drawTimescaleAndShading(
      doc, ganttLeft, timescaleTop, ganttRight, contentBottomY, timescaleBottom,
      range, defaultCalendar, timescaleMode
    );
    drawTableHeader(doc, tableLeft, timescaleTop, timescaleBottom);
    drawTodayLine(doc, ganttLeft, timescaleBottom, contentBottomY, range);
    drawRows(
      doc, pageRows, input.tasks, input.dependencies,
      tableLeft, ganttLeft, ganttRight, rowsTop, ROW_HEIGHT,
      range,
      input.hoursPerDay,
      defaultCalendar,
      calendarsById,
      input.showCriticalPath ?? false
    );
    // Match the web workspace layering: dependency connectors sit OVER the
    // bars, not beneath them. That keeps routing, arrowheads, and elbows
    // readable even when labels are attached to short bars.
    drawDependencyArrows(
      doc, pageRows, input.dependencies,
      ganttLeft, ganttRight, rowsTop, ROW_HEIGHT,
      range, input.showCriticalPath ?? false
    );
    drawFooter(doc, contentLeft, contentRight, contentBottom - FOOTER_HEIGHT, displayPage, totalPages, timelineTitle);
  }

  // ── Page 1…N: Overview (all tasks, full timeline) ─────────────
  let pageCursor = 0;

  for (let p = 0; p < overviewPageCount; p++) {
    const pageRows = rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    const subtitle = overviewPageCount > 1
      ? `Overview — part ${p + 1} of ${overviewPageCount}`
      : "Full Schedule Overview";
    renderPage(
      pageCursor,
      pageCursor + 1,
      pageRows.map((t) => t),
      fullRange,
      getTimelineTitle(fullRange, input.timescale),
      input.timescale ?? null,
      subtitle
    );
    pageCursor++;
  }

  // ── Page N+1…end: Day-by-day slices ──────────────────────────
  for (let s = 0; s < sliceCount; s++) {
    const sliceStartOffset = s * DAYS_PER_SLICE;
    const sliceEndOffset   = Math.min(sliceStartOffset + DAYS_PER_SLICE, totalProjectDays);

    const sliceStart = new Date(fullRange.refStart);
    sliceStart.setDate(sliceStart.getDate() + sliceStartOffset);
    sliceStart.setHours(0, 0, 0, 0);

    const sliceEnd = new Date(fullRange.refStart);
    sliceEnd.setDate(sliceEnd.getDate() + sliceEndOffset);
    sliceEnd.setHours(23, 59, 59, 999);

    const sliceRange: DateRange = {
      refStart:  sliceStart,
      refEnd:    sliceEnd,
      pxPerDay:  slicePxPerDay,
      totalDays: DAYS_PER_SLICE,
    };

    const sliceLabel = formatSliceLabel(sliceStart, sliceEnd);

    // Every slice repeats the full project row order and only changes the
    // visible time window, which makes the PDF read like printed Gantt sheets.
    for (let sp = 0; sp < slicePageCount; sp++) {
      const pageRows = rows.slice(sp * rowsPerPage, (sp + 1) * rowsPerPage);
      const subtitle =
        slicePageCount > 1
          ? `${sliceLabel} — rows ${sp + 1} of ${slicePageCount}`
          : sliceLabel;
      renderPage(
        pageCursor,
        pageCursor + 1,
        pageRows,
        sliceRange,
        getTimelineTitle(sliceRange, input.timescale, true),
        input.timescale ?? "day",
        subtitle
      );
      pageCursor++;
    }
  }

  doc.end();
  return finished;
}

function formatSliceLabel(start: Date, end: Date): string {
  const fmt = (d: Date) =>
    `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  return `${fmt(start)} – ${fmt(end)}`;
}

// ── Drawing helpers ──────────────────────────────────────────────────

function drawHeader(
  doc: PDFKit.PDFDocument,
  schedule: Schedule,
  page: number,
  totalPages: number,
  left: number,
  top: number,
  right: number,
  timelineTitle: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "QUATERLY",
  subtitle?: string
) {
  const height = HEADER_HEIGHT;

  // Header background
  doc.rect(left, top, right - left, height).fill(COLOR.headerBg);

  // Left teal accent stripe (3px) — matches brand identity
  doc.rect(left, top, 3, height).fill(COLOR.bar);

  const innerLeft = left + 12; // after accent stripe

  // ── Top row: schedule name (left) + chip + wordmark (right) ──────────
  const topRowY = top + 10;

  // STRUCTUM wordmark — far right, small
  doc
    .font("Helvetica-Bold")
    .fontSize(7.5)
    .fillColor(COLOR.bar)
    .text("STRUCTUM", right - 76, topRowY, { width: 68, align: "right", lineBreak: false });

  // Timeline mode chip
  const chipText = timelineTitle;
  doc.font("Helvetica-Bold").fontSize(8);
  const chipWidth = Math.max(58, doc.widthOfString(chipText) + 20);
  const chipX = right - 90 - chipWidth;
  const chipY = topRowY - 2;
  doc
    .roundedRect(chipX, chipY, chipWidth, 17, 8.5)
    .fillOpacity(0.18)
    .fill(COLOR.bar)
    .fillOpacity(1);
  doc
    .font("Helvetica-Bold")
    .fontSize(8)
    .fillColor(COLOR.bar)
    .text(chipText, chipX, chipY + 4.5, { width: chipWidth, align: "center", lineBreak: false });

  // Schedule name — left, bold
  doc
    .font("Helvetica-Bold")
    .fontSize(15)
    .fillColor(COLOR.headerText)
    .text(schedule.name, innerLeft, topRowY - 1, {
      width: chipX - innerLeft - 12,
      lineBreak: false,
    });

  // ── Bottom row: subtitle info ─────────────────────────────────────────
  const bottomRowY = top + 33;

  const subtitleText = subtitle
    ? `${subtitle}   ·   Page ${page} of ${totalPages}   ·   Generated ${fmtShortDate(new Date().toISOString())}`
    : `Project start: ${fmtShortDate(schedule.project_start_date)}   ·   Generated ${fmtShortDate(new Date().toISOString())}   ·   Page ${page} of ${totalPages}`;

  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLOR.textMuted)
    .text(subtitleText, innerLeft, bottomRowY, { width: right - innerLeft - 20, lineBreak: false });

  // Bottom separator line
  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(0.75)
    .moveTo(left, top + height)
    .lineTo(right, top + height)
    .stroke();
}

function drawFooter(
  doc: PDFKit.PDFDocument,
  left: number,
  right: number,
  top: number,
  page: number,
  total: number,
  timelineTitle: string
) {
  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(0.5)
    .moveTo(left, top)
    .lineTo(right, top)
    .stroke();
  doc
    .font("Helvetica")
    .fontSize(7.5)
    .fillColor(COLOR.textMuted)
    .text(
      `Structum Scheduling  ·  ${timelineTitle} VIEW  ·  Page ${page} / ${total}`,
      left, top + 4,
      { width: right - left, align: "right" }
    );
}

function drawTableHeader(
  doc: PDFKit.PDFDocument,
  left: number,
  timescaleTop: number,
  timescaleBottom: number
) {
  // Background spans both major and minor timescale rows so the table
  // header lines up cleanly with the Gantt timeline.
  const height = timescaleBottom - timescaleTop;
  doc.rect(left, timescaleTop, TABLE_WIDTH, height).fill(COLOR.timescaleBg);
  // Center the column labels vertically within the timescale strip.
  const labelY = timescaleTop + Math.max(0, (height - 10) / 2);
  let x = left;
  doc.font(COLOR.tableFont).fontSize(9.5).fillColor(COLOR.textMuted);
  for (const col of TABLE_COLS) {
    doc.text(col.label.toUpperCase(), x + 6, labelY, {
      width: col.width - 12,
      align: col.align,
      lineBreak: false,
    });
    x += col.width;
  }
  // Vertical grid lines for header (inner col dividers)
  doc.strokeColor(COLOR.borderStrong).lineWidth(0.5);
  let gx = left;
  for (let i = 0; i < TABLE_COLS.length - 1; i++) {
    gx += TABLE_COLS[i].width;
    doc.moveTo(gx, timescaleTop).lineTo(gx, timescaleBottom).stroke();
  }
  // Strong right edge of table (divider between table and Gantt)
  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(1)
    .moveTo(left + TABLE_WIDTH, timescaleTop)
    .lineTo(left + TABLE_WIDTH, timescaleBottom)
    .stroke();
}

function drawTimescaleAndShading(
  doc: PDFKit.PDFDocument,
  left: number,
  timescaleTop: number,
  right: number,
  bodyBottom: number,
  timescaleBottom: number,
  range: DateRange,
  calendar: Calendar | null,
  timescaleMode: TimescaleLevel | null
) {
  const headerBottom = timescaleTop;
  const minorTop = headerBottom + TIMESCALE_MAJOR_HEIGHT;
  const calendarForHeader = calendar
    ? {
        workweek: calendar.workweek,
        holidays: calendar.holidays,
        exceptions: calendar.exceptions,
        allow_weekend_work: calendar.allow_weekend_work,
      }
    : null;
  const effectiveTimescale = timescaleMode ?? "week";
  const showDayLabels =
    effectiveTimescale === "day" && range.pxPerDay >= 14;
  const showWeekLabels =
    effectiveTimescale === "week" ||
    (!showDayLabels && effectiveTimescale !== "month" && effectiveTimescale !== "quarter");
  const showMonthMinorLabels =
    effectiveTimescale === "month" || effectiveTimescale === "quarter";

  doc.rect(left, headerBottom, right - left, TIMESCALE_MAJOR_HEIGHT).fill(COLOR.timescaleBg);
  doc.rect(left, minorTop, right - left, TIMESCALE_MINOR_HEIGHT).fill(COLOR.timescaleAlt);

  // Day cells: shade non-working time through the minor header row and the
  // gantt body so the PDF matches the live schedule's weekend pattern.
  const dayCursor = new Date(range.refStart);
  dayCursor.setHours(0, 0, 0, 0);
  for (let di = 0; di < range.totalDays; di++) {
    const dx = left + di * range.pxPerDay;
    if (dx >= right) break;
    const nextX = Math.min(right, dx + range.pxPerDay);
    const cellWidth = Math.max(nextX - dx, 0.5);
    const reason = getNonWorkingReason(dayCursor, calendarForHeader);
    const isNonWorking = reason !== null;
    const shade =
      reason === "holiday" || reason === "exception"
        ? COLOR.holiday
        : COLOR.weekend;

    if (isNonWorking) {
      doc.rect(dx, minorTop, cellWidth, TIMESCALE_MINOR_HEIGHT).fill(shade);
      for (let stripeY = timescaleBottom, stripe = 0; stripeY < bodyBottom; stripeY += ROW_HEIGHT, stripe++) {
        const stripeHeight = Math.min(ROW_HEIGHT, bodyBottom - stripeY);
        const stripeShade =
          reason === "holiday" || reason === "exception"
            ? stripe % 2 === 0
              ? COLOR.holiday
              : COLOR === LIGHT_COLOR
              ? "#FFEAEA"
              : COLOR.holiday
            : stripe % 2 === 0
            ? COLOR.weekend
            : COLOR === LIGHT_COLOR
            ? "#F5F6F8"
            : "#1A1A1E";
        doc.rect(dx, stripeY, cellWidth, stripeHeight).fill(stripeShade);
      }
    }

    // Daily grid line through minor row and gantt body.
    doc
      .strokeColor(di === 0 ? COLOR.borderStrong : COLOR.border)
      .lineWidth(di === 0 ? 0.45 : 0.2)
      .moveTo(dx, minorTop)
      .lineTo(dx, bodyBottom)
      .stroke();

    if (showDayLabels && cellWidth >= 12) {
      doc
        .font("Helvetica-Bold")
        .fontSize(7)
        .fillColor(COLOR.textMuted)
        .text(DAY_SHORT[dayCursor.getDay()], dx, minorTop + 2, {
          width: cellWidth,
          align: "center",
          lineBreak: false,
        });
      if (cellWidth >= 16) {
        doc
          .font("Helvetica")
          .fontSize(8)
          .fillColor(isNonWorking ? COLOR.textMuted : COLOR.text)
          .text(String(dayCursor.getDate()), dx, minorTop + 10, {
            width: cellWidth,
            align: "center",
            lineBreak: false,
          });
      }
    }

    dayCursor.setDate(dayCursor.getDate() + 1);
  }

  // Major ticks (months).
  const monthCursor = new Date(
    range.refStart.getFullYear(),
    range.refStart.getMonth(),
    1
  );
  const majorLabelY = headerBottom + Math.max(0, (TIMESCALE_MAJOR_HEIGHT - 10) / 2);
  doc.font("Helvetica-Bold").fontSize(10).fillColor(COLOR.textBright);
  while (monthCursor < range.refEnd) {
    const next = new Date(
      monthCursor.getFullYear(),
      monthCursor.getMonth() + 1,
      1
    );
    const x = left + dayOffset(monthCursor, range.refStart) * range.pxPerDay;
    const nextX = left + dayOffset(next, range.refStart) * range.pxPerDay;
    const cx = Math.max(x, left);
    const cw = Math.min(nextX, right) - cx;
    if (cw > 62) {
      const monthLabel = fitSingleLine(
        doc.font("Helvetica-Bold").fontSize(10),
        `${MONTHS_SHORT[monthCursor.getMonth()]} ${monthCursor.getFullYear()}`,
        cw - 12
      );
      doc.text(
        monthLabel,
        cx + 6,
        majorLabelY,
        { width: cw - 12, align: "left", lineBreak: false }
      );
    }
    if (x > left) {
      doc
        .strokeColor(COLOR.borderStrong)
        .lineWidth(0.45)
        .moveTo(x, headerBottom)
        .lineTo(x, bodyBottom)
        .stroke();
    }
    monthCursor.setTime(next.getTime());
  }

  // Weekly labels for compressed views.
  if (showWeekLabels) {
    const weekCursor = new Date(range.refStart);
    weekCursor.setHours(0, 0, 0, 0);
    const dow = weekCursor.getDay();
    const daysToMonday = dow === 0 ? -6 : 1 - dow;
    weekCursor.setDate(weekCursor.getDate() + daysToMonday);
    const minorLabelY =
      minorTop + Math.max(0, (TIMESCALE_MINOR_HEIGHT - 9) / 2);
    while (weekCursor < range.refEnd) {
      const x = left + dayOffset(weekCursor, range.refStart) * range.pxPerDay;
      if (x >= left && x < right) {
        doc
          .font("Helvetica")
          .fontSize(8.5)
          .fillColor(COLOR.textMuted)
          .text(
            `${MONTHS_SHORT[weekCursor.getMonth()]} ${weekCursor.getDate()}`,
            x + 4,
            minorLabelY,
            {
              width: Math.max(24, range.pxPerDay * 7 - 8),
              align: "left",
              lineBreak: false,
            }
          );
      }
      weekCursor.setDate(weekCursor.getDate() + 7);
    }
  }

  if (showMonthMinorLabels) {
    const monthCursorMinor = new Date(
      range.refStart.getFullYear(),
      range.refStart.getMonth(),
      1
    );
    const minorLabelY =
      minorTop + Math.max(0, (TIMESCALE_MINOR_HEIGHT - 9) / 2);
    while (monthCursorMinor < range.refEnd) {
      const next = new Date(
        monthCursorMinor.getFullYear(),
        monthCursorMinor.getMonth() + 1,
        1
      );
      const x = left + dayOffset(monthCursorMinor, range.refStart) * range.pxPerDay;
      const nextX = left + dayOffset(next, range.refStart) * range.pxPerDay;
      const width = Math.min(nextX, right) - Math.max(x, left);
      if (width > 16) {
        doc
          .font("Helvetica")
          .fontSize(8.5)
          .fillColor(COLOR.textMuted)
          .text(
            MONTHS_SHORT[monthCursorMinor.getMonth()],
            Math.max(x, left) + 4,
            minorLabelY,
            {
              width: width - 8,
              align: "left",
              lineBreak: false,
            }
          );
      }
      monthCursorMinor.setTime(next.getTime());
    }
  }

  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(0.5)
    .moveTo(left, timescaleBottom)
    .lineTo(right, timescaleBottom)
    .stroke();

  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(1)
    .moveTo(left, headerBottom)
    .lineTo(left, bodyBottom)
    .stroke();
}

function drawTodayLine(
  doc: PDFKit.PDFDocument,
  left: number,
  top: number,
  bottom: number,
  range: DateRange
) {
  const today = new Date();
  if (today < range.refStart || today > range.refEnd) return;
  const x = left + dayOffset(today, range.refStart) * range.pxPerDay;

  // Vertical line
  doc
    .strokeColor(COLOR.today)
    .lineWidth(1.2)
    .moveTo(x, top)
    .lineTo(x, bottom)
    .stroke();

  // TODAY pill — sits just below the timescale line (at `top`)
  // so it's immediately identifiable without cluttering the bar area.
  const pillW = 38;
  const pillH = 13;
  const pillX = x - pillW / 2;
  const pillY = top + 2;
  doc
    .roundedRect(pillX, pillY, pillW, pillH, 6)
    .fillColor(COLOR.today)
    .fill();
  doc
    .font("Helvetica-Bold")
    .fontSize(6.5)
    .fillColor(COLOR === LIGHT_COLOR ? "#000000" : "#FFFFFF")
    .text("TODAY", pillX, pillY + 3.5, {
      width: pillW,
      align: "center",
      lineBreak: false,
    });
}

function drawRows(
  doc: PDFKit.PDFDocument,
  pageRows: Task[],
  allTasks: Task[],
  _dependencies: Dependency[],
  tableLeft: number,
  ganttLeft: number,
  ganttRight: number,
  rowsTop: number,
  rowH: number,
  range: DateRange,
  hoursPerDay: number,
  defaultCalendar: Calendar | null,
  calendarsById: Map<string, Calendar>,
  showCriticalPath: boolean
) {
  doc.save();

  for (let i = 0; i < pageRows.length; i++) {
    const task = pageRows[i];
    const rowTop = rowsTop + i * rowH;
    const isAlt = i % 2 === 1;
    const isSummary = task.is_summary;
    const isMilestone = task.is_milestone;
    const isInspection = task.is_permit_inspection;
    // Only treat the task as visually-critical when the on-screen
    // Critical Path overlay is enabled. Otherwise paint everything
    // teal — same rule the live Gantt follows.
    const isCritical = showCriticalPath && task.is_critical;

    // Table column: solid row stripe so the text pane has a clean background.
    // Gantt area is intentionally left transparent so the weekend/holiday
    // shading drawn by drawTimescaleAndShading shows through cleanly.
    doc.rect(tableLeft, rowTop, TABLE_WIDTH, rowH).fill(isAlt ? COLOR.rowAlt : COLOR.rowBg);
    // Subtle alternating tint in Gantt area — does NOT cover shading,
    // just blends a very faint layer for readability on non-weekend rows.
    if (isAlt) {
      doc.save();
      doc.opacity(0.18).rect(ganttLeft, rowTop, ganttRight - ganttLeft, rowH).fill(COLOR.rowAlt);
      doc.restore();
    }
    // Bottom border across the full row width (thin separator between rows).
    doc.strokeColor(COLOR.border).lineWidth(0.2)
      .moveTo(tableLeft, rowTop + rowH).lineTo(ganttRight, rowTop + rowH).stroke();

    // ── Table cells ──
    let cx = tableLeft;
    const cellY = rowTop + 5;
    const indentPx = task.outline_level * 8;
    const wbs = computeWbs(task.task_uid, allTasks);

    const cells: Record<string, string> = {
      id: String(task.display_id),
      wbs: wbs ?? "",
      name: task.name,
    };
    const textColor = isSummary ? COLOR.textBright : COLOR.text;
    // Summary rows use the color-palette's bold/regular preference so light
    // mode doesn't render summary names in the same heavy weight as dark mode.
    doc.font(isSummary ? COLOR.tableFont : "Helvetica").fontSize(9.5).fillColor(textColor);
    for (const col of TABLE_COLS) {
      const value = cells[col.key] ?? "";
      if (col.key !== "name") {
        const padLeft = 4;
        doc.text(value, cx + padLeft, cellY, {
          width: col.width - padLeft - 4,
          align: col.align,
          ellipsis: true,
          lineBreak: false,
        });
        cx += col.width;
        continue;
      }

      const baseX = cx + 4 + indentPx;
      let textX = baseX;
      if (isSummary) {
        drawChevronDown(doc, baseX, rowTop + rowH / 2 - 2, COLOR.textMuted);
        textX += 14;
      } else if (isMilestone) {
        drawDiamondGlyph(doc, baseX + 4.5, rowTop + rowH / 2, COLOR.milestone, 4.2);
        textX += 14;
      }
      if (isInspection) {
        drawInspectionGlyph(doc, textX, rowTop + rowH / 2 - 4, COLOR.inspection);
        textX += 14;
      }
      doc.text(value, textX, cellY, {
        width: Math.max(col.width - (textX - cx) - 4, 16),
        align: col.align,
        ellipsis: true,
        lineBreak: false,
      });
      cx += col.width;
    }

    // ── Row border (bottom) — only across the table area; the gantt
    //   already has its own week/month grid lines and another row
    //   border on top of them looks noisy. ──
    doc
      .strokeColor(COLOR.border)
      .lineWidth(0.25)
      .moveTo(tableLeft, rowTop + rowH)
      .lineTo(tableLeft + TABLE_WIDTH, rowTop + rowH)
      .stroke();

    // Vertical grid lines in table (inner col dividers, subtle)
    let gx = tableLeft;
    for (let ci = 0; ci < TABLE_COLS.length - 1; ci++) {
      gx += TABLE_COLS[ci].width;
      doc
        .strokeColor(COLOR.border)
        .lineWidth(0.25)
        .moveTo(gx, rowTop)
        .lineTo(gx, rowTop + rowH)
        .stroke();
    }
    // Strong divider — table/Gantt boundary
    doc
      .strokeColor(COLOR.borderStrong)
      .lineWidth(0.75)
      .moveTo(tableLeft + TABLE_WIDTH, rowTop)
      .lineTo(tableLeft + TABLE_WIDTH, rowTop + rowH)
      .stroke();

    // ── Gantt bar / milestone / summary ──
    // Clip each row's Gantt drawing to its own row rect so labels and bars
    // from one row can never bleed into adjacent rows (prevents garbled text).
    doc.save();
    doc.rect(ganttLeft, rowTop, ganttRight - ganttLeft, rowH).clip();

    if (!task.start_at && !task.finish_at) { doc.restore(); continue; }
    const sd = task.start_at ? new Date(task.start_at) : null;
    const fd = task.finish_at ? new Date(task.finish_at) : sd;
    if (!sd && !fd) { doc.restore(); continue; }
    const start = sd ?? fd!;
    const finish = fd ?? sd!;
    const x0 = ganttLeft + dayOffset(start, range.refStart) * range.pxPerDay;
    const x1 = ganttLeft + dayOffset(finish, range.refStart) * range.pxPerDay;
    const cx0 = Math.max(x0, ganttLeft);
    const cx1 = Math.min(x1, ganttRight);
    const cw  = Math.max(2, cx1 - cx0);
    const by  = rowTop + BAR_PAD;

    if (isMilestone) {
      const cy = rowTop + rowH / 2;
      const r = 5;
      // Diamond
      doc
        .moveTo(x0, cy - r)
        .lineTo(x0 + r, cy)
        .lineTo(x0, cy + r)
        .lineTo(x0 - r, cy)
        .closePath()
        .fillColor(isCritical ? COLOR.critical : COLOR.milestone)
        .fill();
    } else if (isSummary) {
      // Thin summary line (3px) with bracket ticks — matches the web Gantt's
      // thin summary bar style so container tasks read as structure, not bars.
      const sumColor = isCritical ? COLOR.critical : COLOR.summary;
      const summaryHeight = 3;
      const summaryY = by + (BAR_HEIGHT - summaryHeight) / 2;
      doc
        .roundedRect(cx0, summaryY, cw, summaryHeight, 1)
        .fillColor(sumColor)
        .fill();
      // Down-tick brackets at each end
      doc.fillColor(sumColor);
      doc
        .moveTo(cx0, summaryY)
        .lineTo(cx0 + 2, summaryY)
        .lineTo(cx0, summaryY + summaryHeight + 3)
        .closePath()
        .fill();
      doc
        .moveTo(cx1, summaryY)
        .lineTo(cx1 - 2, summaryY)
        .lineTo(cx1, summaryY + summaryHeight + 3)
        .closePath()
        .fill();
      // Summary task name — anchored at the start of the bar like the web Gantt.
      const summaryLabelWidth = Math.min(Math.max(doc.widthOfString(task.name) + 18, 84), 220);
      const sumLabelX = Math.min(Math.max(cx0 + 2, ganttLeft + 2), ganttRight - summaryLabelWidth - 2);
      const sumLabelY = Math.max(rowTop + 1, summaryY - 16);
      const sumLabelW = Math.min(summaryLabelWidth, ganttRight - sumLabelX - 2);
      if (sumLabelW > 40) {
        const summaryLabel = fitSingleLine(doc.font(COLOR.labelFont).fontSize(8.5), task.name, sumLabelW - 12);
        doc
          .roundedRect(sumLabelX, sumLabelY, sumLabelW, 13, 6)
          .fillColor(COLOR === LIGHT_COLOR ? "#E5F7F6" : "#18262B")
          .fill();
        doc
          .font(COLOR.labelFont)
          .fontSize(8.5)
          .fillColor(COLOR.textBright)
          .text(summaryLabel, sumLabelX + 6, sumLabelY + 3, {
            width: sumLabelW - 12,
            align: "left",
            ellipsis: true,
            lineBreak: false,
          });
      }
    } else {
      const barColor = isCritical
        ? COLOR.critical
        : isInspection
        ? COLOR.inspection
        : COLOR.bar;

      const fillPct = Math.max(0, Math.min(100, Number(task.percent_complete) || 0));
      doc
        .roundedRect(cx0, by, cw, BAR_HEIGHT, 2)
        .fillColor(barColor)
        .fill();
      if (fillPct > 0) {
        const progressWidth = (cw * fillPct) / 100;
        doc
          .roundedRect(cx0, by, progressWidth, BAR_HEIGHT, 2)
          .fillColor(COLOR.barProgress)
          .fill();
      }

      // Bar label — start on the bar itself. When the bar is too narrow,
      // let the text continue beyond the bar instead of rendering a fake
      // second bar. This matches the live Gantt much more closely.
      const labelAnchorLeft = cx0 + 6;
      const barTextY = by + (BAR_HEIGHT - 9) / 2;
      const labelInsideWidth = Math.max(cw - 12, 0);
      const fullInsideLabelWidth =
        doc.font(COLOR.labelFont).fontSize(8.5).widthOfString(task.name) + 12;
      const canFitFullInside =
        labelInsideWidth > 0 && fullInsideLabelWidth <= labelInsideWidth;
      if (canFitFullInside) {
        doc
          .font(COLOR.labelFont)
          .fontSize(8.5)
          .fillColor(COLOR.barLabel)
          .text(task.name, labelAnchorLeft, barTextY, {
            width: labelInsideWidth,
            align: "left",
            lineBreak: false,
          });
      } else {
        const attachedLabelWidth = Math.max(
          Math.min(doc.font(COLOR.labelFont).fontSize(8.2).widthOfString(task.name) + 16, ganttRight - labelAnchorLeft - 2),
          56
        );
        if (attachedLabelWidth > 16) {
          const attachedLabel = fitSingleLine(
            doc.font(COLOR.labelFont).fontSize(8.2),
            task.name,
            attachedLabelWidth
          );
          doc
            .font(COLOR.labelFont)
            .fontSize(8.2)
            .fillColor(COLOR.barLabel)
            .text(attachedLabel, labelAnchorLeft, barTextY, {
              width: attachedLabelWidth,
              align: "left",
              lineBreak: false,
            });
        }
      }
    }

    // End of per-row Gantt clip context
    doc.restore();
  }

  // End of outer save() at the top of drawRows
  doc.restore();
}

// ── Dependency arrows ──────────────────────────────────────────────────
// Draw FS / SS / FF / SF connectors between tasks the way the on-screen
// Gantt does. We only render arrows where BOTH endpoints land on the
// current page — a half-arrow that vanishes off the bottom looks worse
// than no arrow at all.

const ARROW_HEAD_LEN = 7;
const ARROW_HEAD_WIDTH = 6;
const ELBOW_GAP = 12;

function drawDependencyArrows(
  doc: PDFKit.PDFDocument,
  pageRows: Task[],
  dependencies: Dependency[],
  ganttLeft: number,
  ganttRight: number,
  rowsTop: number,
  rowH: number,
  range: DateRange,
  showCriticalPath: boolean
) {
  if (dependencies.length === 0 || pageRows.length === 0) return;

  // Index every task that lives on the current page so we can look up
  // its row and bar geometry by task_uid in O(1).
  type RowInfo = { task: Task; rowIndex: number };
  const onPage = new Map<string, RowInfo>();
  for (let i = 0; i < pageRows.length; i++) {
    onPage.set(pageRows[i].task_uid, { task: pageRows[i], rowIndex: i });
  }

  doc.save();
  // Clip arrows to the Gantt area — never let them draw into the task table.
  const rowsBottom = rowsTop + pageRows.length * rowH;
  doc.rect(ganttLeft, rowsTop, ganttRight - ganttLeft, rowsBottom - rowsTop).clip();
  doc.lineCap("round").lineJoin("round");

  for (const dep of dependencies) {
    const pred = onPage.get(dep.predecessor_task_uid);
    const succ = onPage.get(dep.successor_task_uid);
    if (!pred || !succ) continue;
    if (!pred.task.start_at && !pred.task.finish_at) continue;
    if (!succ.task.start_at && !succ.task.finish_at) continue;

    const predBar = barRect(pred.task, range, ganttLeft, ganttRight, rowsTop, pred.rowIndex, rowH);
    const succBar = barRect(succ.task, range, ganttLeft, ganttRight, rowsTop, succ.rowIndex, rowH);
    if (!predBar || !succBar) continue;

    const linkType = (dep.link_type ?? "FS") as "FS" | "SS" | "FF" | "SF";
    const geometry = computeDependencyGeometry(
      dep,
      predBar,
      succBar,
      linkType
    );
    if (!geometry) continue;

    const isHighlighted = showCriticalPath && !!dep.is_driving;
    const stroke = isHighlighted
      ? COLOR.critical
      : COLOR === LIGHT_COLOR
      ? "#5E7C84"
      : "#86A7AF";
    const lineW = isHighlighted ? 2.15 : 1.8;
    const arrowOpacity = isHighlighted ? 0.98 : 0.96;

    doc
      .strokeColor(stroke)
      .fillColor(stroke)
      .lineWidth(lineW)
      .opacity(arrowOpacity);

    doc.moveTo(geometry.points[0].x, geometry.points[0].y);
    for (let i = 1; i < geometry.points.length; i++) {
      doc.lineTo(geometry.points[i].x, geometry.points[i].y);
    }
    doc.stroke();

    doc
      .fillColor(stroke)
      .circle(geometry.from.x, geometry.from.y, isHighlighted ? 2.4 : 1.8)
      .fill();
    doc
      .fillColor(stroke)
      .circle(geometry.to.x, geometry.to.y, isHighlighted ? 2.4 : 1.8)
      .fill();

    const prevPoint = geometry.points[geometry.points.length - 2];
    const endPoint = geometry.points[geometry.points.length - 1];
    drawArrowHead(
      doc,
      endPoint.x,
      endPoint.y,
      endPoint.x >= prevPoint.x ? "right" : "left"
    );

    doc.opacity(1).fillColor(COLOR.text);
  }

  doc.restore();
}

interface Point {
  x: number;
  y: number;
}

interface DependencyGeometry {
  points: Point[];
  from: Point;
  to: Point;
}

function computeDependencyGeometry(
  dep: Dependency,
  predBar: BarRect,
  succBar: BarRect,
  linkType: "FS" | "SS" | "FF" | "SF"
): DependencyGeometry | null {
  const predCenterY = predBar.y + predBar.h / 2;
  const succCenterY = succBar.y + succBar.h / 2;

  let from: Point;
  let to: Point;
  let isStartTarget: boolean;

  switch (linkType) {
    case "FS":
      from = { x: predBar.x1, y: predCenterY };
      to = { x: succBar.x0, y: succCenterY };
      isStartTarget = true;
      break;
    case "SS":
      from = { x: predBar.x0, y: predCenterY };
      to = { x: succBar.x0, y: succCenterY };
      isStartTarget = true;
      break;
    case "FF":
      from = { x: predBar.x1, y: predCenterY };
      to = { x: succBar.x1, y: succCenterY };
      isStartTarget = false;
      break;
    case "SF":
      from = { x: predBar.x0, y: predCenterY };
      to = { x: succBar.x1, y: succCenterY };
      isStartTarget = false;
      break;
    default:
      return null;
  }

  return {
    from,
    to,
    points: buildDependencyPoints(from, to, linkType, isStartTarget, predBar, succBar),
  };
}

function buildDependencyPoints(
  from: Point,
  to: Point,
  linkType: "FS" | "SS" | "FF" | "SF",
  isStartTarget: boolean,
  predBar: BarRect,
  succBar: BarRect
): Point[] {
  const exitsRight = linkType === "FS" || linkType === "FF";
  const entersLeft = isStartTarget;

  const stubOut = exitsRight ? ELBOW_GAP : -ELBOW_GAP;
  const stubIn = entersLeft ? -ELBOW_GAP : ELBOW_GAP;

  const midX1 = from.x + stubOut;
  const midX2 = to.x + stubIn;

  if ((exitsRight && midX1 < midX2) || (!exitsRight && midX1 > midX2)) {
    return [
      from,
      { x: midX1, y: from.y },
      { x: midX1, y: to.y },
      to,
    ];
  }

  const goDown = from.y <= to.y;
  const detourY = goDown
    ? Math.max(from.y, to.y) + predBar.h * 0.9
    : Math.min(from.y, to.y) - predBar.h * 0.9;

  return [
    from,
    { x: midX1, y: from.y },
    { x: midX1, y: detourY },
    { x: midX2, y: detourY },
    { x: midX2, y: to.y },
    to,
  ];
}

interface BarRect { x0: number; x1: number; y: number; h: number; }
function barRect(
  task: Task,
  range: DateRange,
  ganttLeft: number,
  ganttRight: number,
  rowsTop: number,
  rowIndex: number,
  rowH: number
): BarRect | null {
  const sd = task.start_at ? new Date(task.start_at) : null;
  const fd = task.finish_at ? new Date(task.finish_at) : sd;
  if (!sd && !fd) return null;
  const start = sd ?? fd!;
  const finish = fd ?? sd!;
  const xRaw0 = ganttLeft + dayOffset(start, range.refStart) * range.pxPerDay;
  const xRaw1 = ganttLeft + dayOffset(finish, range.refStart) * range.pxPerDay;
  const x0 = Math.max(xRaw0, ganttLeft);
  const x1 = Math.min(xRaw1, ganttRight);
  if (x1 <= ganttLeft || x0 >= ganttRight) return null;
  const rowTop = rowsTop + rowIndex * rowH;
  const y = rowTop + BAR_PAD;
  return { x0, x1, y, h: BAR_HEIGHT };
}

function drawArrowHead(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  pointing: "left" | "right"
) {
  const dir = pointing === "right" ? 1 : -1;
  doc
    .moveTo(x, y)
    .lineTo(x - dir * ARROW_HEAD_LEN, y - ARROW_HEAD_WIDTH / 2)
    .lineTo(x - dir * ARROW_HEAD_LEN, y + ARROW_HEAD_WIDTH / 2)
    .closePath()
    .fill();
}
