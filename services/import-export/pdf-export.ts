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
import type { Calendar, Dependency, Schedule, Task } from "@/types";
import { computeWbs } from "@/lib/grid-helpers";

// ── Layout constants (in PDF points; 72 pt = 1 inch) ──────────────────
const PAGE = { width: 1190, height: 842 }; // A3 landscape — wide enough for ~3 months of week-zoom timeline
const MARGIN = { top: 14, right: 14, bottom: 14, left: 14 };

const HEADER_HEIGHT = 44;       // compact header
const HEADER_GAP = 6;           // tight gap between header strip and timescale
const FOOTER_HEIGHT = 18;
const TIMESCALE_MAJOR_HEIGHT = 22;  // ↑ from 16 — month labels were cramped
const TIMESCALE_MINOR_HEIGHT = 20;  // ↑ from 16
const TIMESCALE_HEIGHT = TIMESCALE_MAJOR_HEIGHT + TIMESCALE_MINOR_HEIGHT;
const ROW_HEIGHT = 24;          // ↑ from 18 — comfortable row stride
const BAR_HEIGHT = 12;          // ↑ from 10 — proportional to new row height
const BAR_PAD = (ROW_HEIGHT - BAR_HEIGHT) / 2;

// Task table columns (left side).
// Duration / Start / Finish removed → those 192pt go to the Gantt,
// giving the timeline roughly 30 % more horizontal space.
const TABLE_COLS = [
  { key: "id",   label: "ID",        width: 32,  align: "right" as const },
  { key: "wbs",  label: "WBS",       width: 44,  align: "left"  as const },
  { key: "name", label: "Task Name", width: 220, align: "left"  as const },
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
};

// Colors — light mode. Mirrors globals.css [data-theme="light"] variables.
// Critical red is DC2626 (WCAG AA on white). Bars on white need a darker
// label so we flip barLabel to near-black.
const LIGHT_COLOR = {
  pageBg:      "#FFFFFF",
  panelBg:     "#F0F2F5",
  rowBg:       "#FFFFFF",
  rowAlt:      "#F7FAFB",
  rowSelected: "#D9F2F1",
  text:        "#111827",
  textMuted:   "#6B7280",
  textBright:  "#030712",
  border:      "#E2E8F0",
  borderStrong:"#CBD5E0",
  bar:         "#2DBDB6",
  barProgress: "#1A8A85",
  barLabel:    "#0A1A1A",
  summary:     "#1A8A85",
  critical:    "#DC2626",
  milestone:   "#D97706",
  weekend:     "#F0F2F5",
  holiday:     "#FEE2E2",
  today:       "#D97706",
  headerBg:    "#EDF2F7",
  headerText:  "#111827",
  timescaleBg: "#F8F9FA",
  timescaleAlt:"#EDF2F7",
};

// Active palette — swapped by renderSchedulePdf based on lightMode flag.
let COLOR = DARK_COLOR;

// ── Helpers ───────────────────────────────────────────────────────────

const MONTHS_SHORT = [
  "Jan","Feb","Mar","Apr","May","Jun",
  "Jul","Aug","Sep","Oct","Nov","Dec",
];

function fmtShortDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${String(d.getFullYear()).slice(2)}`;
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
  ganttWidth: number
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
  const pxPerDay = ganttWidth / totalDays;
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

// ── PDF generation ────────────────────────────────────────────────────

export interface SchedulePdfInput {
  schedule: Schedule;
  tasks: Task[];
  dependencies: Dependency[];
  calendar?: Calendar | null;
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
  const fullRange = computeRange(rows, input.schedule.project_start_date, ganttWidth);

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
    pageTitle?: string       // optional subtitle for slice pages
  ) {
    if (pageIdx > 0) doc.addPage({ size: [PAGE.width, PAGE.height], margin: 0 });
    doc.rect(0, 0, PAGE.width, PAGE.height).fill(COLOR.pageBg);

    const contentBottomY = rowsTop + pageRows.length * ROW_HEIGHT;

    drawHeader(doc, input.schedule, displayPage, totalPages, contentLeft, contentTop, contentRight, pageTitle);
    drawTimescaleAndShading(
      doc, ganttLeft, timescaleTop, ganttRight, contentBottomY, timescaleBottom,
      range, input.calendar ?? null
    );
    drawTableHeader(doc, tableLeft, timescaleTop, timescaleBottom);
    drawTodayLine(doc, ganttLeft, timescaleBottom, contentBottomY, range);
    drawRows(
      doc, pageRows, input.tasks, input.dependencies,
      tableLeft, ganttLeft, ganttRight, rowsTop, ROW_HEIGHT,
      range, input.hoursPerDay, input.showCriticalPath ?? false
    );
    drawDependencyArrows(
      doc, pageRows, input.dependencies,
      ganttLeft, ganttRight, rowsTop, ROW_HEIGHT,
      range, input.showCriticalPath ?? false
    );
    drawFooter(doc, contentLeft, contentRight, contentBottom - FOOTER_HEIGHT, displayPage, totalPages);
  }

  // ── Page 1…N: Overview (all tasks, full timeline) ─────────────
  let pageCursor = 0;

  for (let p = 0; p < overviewPageCount; p++) {
    const pageRows = rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    const subtitle = overviewPageCount > 1
      ? `Overview — part ${p + 1} of ${overviewPageCount}`
      : "Full Schedule Overview";
    renderPage(pageCursor, pageCursor + 1, pageRows.map((t) => t), fullRange, subtitle);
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
      renderPage(pageCursor, pageCursor + 1, pageRows, sliceRange, subtitle);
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
  subtitle?: string
) {
  const height = HEADER_HEIGHT;
  // Header background
  doc.rect(left, top, right - left, height).fill(COLOR.headerBg);

  // Structum wordmark (small, muted — top-right)
  doc
    .font("Helvetica-Bold")
    .fontSize(7)
    .fillColor(COLOR.bar)
    .text("STRUCTUM", right - 70, top + 7, { width: 62, align: "right", lineBreak: false });

  // Schedule name
  doc
    .fillColor(COLOR.headerText)
    .font("Helvetica-Bold")
    .fontSize(13)
    .text(schedule.name, left + 10, top + 7, { width: right - left - 160, lineBreak: false });

  // Subtitle row — shows page label OR slice date range
  const subtitleText = subtitle
    ? `${subtitle}   ·   Page ${page} of ${totalPages}   ·   Generated ${fmtShortDate(new Date().toISOString())}`
    : `Project start: ${fmtShortDate(schedule.project_start_date)}   ·   Generated ${fmtShortDate(new Date().toISOString())}   ·   Page ${page} of ${totalPages}`;

  doc
    .font("Helvetica")
    .fontSize(7.5)
    .fillColor(COLOR.textMuted)
    .text(subtitleText, left + 10, top + 24, { width: right - left - 20, lineBreak: false });

  // Bottom separator
  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(0.5)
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
  total: number
) {
  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(0.5)
    .moveTo(left, top)
    .lineTo(right, top)
    .stroke();
  doc
    .font("Helvetica")
    .fontSize(7)
    .fillColor(COLOR.textMuted)
    .text(`Structum Scheduling   ·   Page ${page} / ${total}`, left, top + 4, {
      width: right - left,
      align: "right",
    });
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
  const labelY = timescaleTop + Math.max(0, (height - 9) / 2);
  let x = left;
  doc.font("Helvetica-Bold").fontSize(8.5).fillColor(COLOR.textMuted);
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
  calendar: Calendar | null
) {
  // Helper: redirect old `headerBottom` usages to the param above.
  // (Internal renaming — the maths below all use timescaleTop.)
  const headerBottom = timescaleTop;
  // Column shading for non-working days (full-height behind rows).
  const cur = new Date(range.refStart);
  for (let i = 0; i < range.totalDays; i++) {
    const x = left + i * range.pxPerDay;
    const w = range.pxPerDay;
    const holiday = isHolidayLike(cur, calendar);
    if (holiday) {
      doc.rect(x, timescaleBottom, w, bodyBottom - timescaleBottom).fill(COLOR.holiday);
    } else if (isWeekend(cur)) {
      doc.rect(x, timescaleBottom, w, bodyBottom - timescaleBottom).fill(COLOR.weekend);
    }
    cur.setDate(cur.getDate() + 1);
  }

  // Major (month) row background
  doc
    .rect(left, headerBottom, right - left, TIMESCALE_MAJOR_HEIGHT)
    .fill(COLOR.timescaleBg);
  // Minor (day/week) row background
  doc
    .rect(
      left,
      headerBottom + TIMESCALE_MAJOR_HEIGHT,
      right - left,
      TIMESCALE_MINOR_HEIGHT
    )
    .fill(COLOR.timescaleAlt);

  const showDayLabels = range.pxPerDay >= 22;
  const showWeekLabels = !showDayLabels && range.pxPerDay * 7 >= 42;

  // ── Major ticks (months) ──
  const monthCursor = new Date(range.refStart.getFullYear(), range.refStart.getMonth(), 1);
  // Vertically centre the month label inside the major strip.
  const majorLabelY = headerBottom + Math.max(0, (TIMESCALE_MAJOR_HEIGHT - 10) / 2);
  doc.font("Helvetica-Bold").fontSize(9).fillColor(COLOR.textBright);
  while (monthCursor < range.refEnd) {
    const next = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1);
    const x = left + dayOffset(monthCursor, range.refStart) * range.pxPerDay;
    const nextX = left + dayOffset(next, range.refStart) * range.pxPerDay;
    const cx = Math.max(x, left);
    const cw = Math.min(nextX, right) - cx;
    if (cw > 12) {
      doc.text(
        `${MONTHS_SHORT[monthCursor.getMonth()]} ${monthCursor.getFullYear()}`,
        cx + 6,
        majorLabelY,
        { width: cw - 12, align: "left", lineBreak: false }
      );
    }
    if (x > left) {
      doc
        .strokeColor(COLOR.borderStrong)
        .lineWidth(0.5)
        .moveTo(x, headerBottom)
        .lineTo(x, bodyBottom)
        .stroke();
    }
    monthCursor.setTime(next.getTime());
  }

  // ── Minor ticks (week starts — Mondays) ──
  const minorLabelY = headerBottom + TIMESCALE_MAJOR_HEIGHT
    + Math.max(0, (TIMESCALE_MINOR_HEIGHT - 9) / 2);
  const weekCursor = new Date(range.refStart);
  weekCursor.setHours(0, 0, 0, 0);
  const dow = weekCursor.getDay();
  const daysToMonday = dow === 0 ? -6 : 1 - dow;
  weekCursor.setDate(weekCursor.getDate() + daysToMonday);
  while (weekCursor < range.refEnd) {
    const x = left + dayOffset(weekCursor, range.refStart) * range.pxPerDay;
    if (x >= left && showWeekLabels) {
      const label = `${MONTHS_SHORT[weekCursor.getMonth()]} ${weekCursor.getDate()}`;
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(COLOR.textMuted)
        .text(label, x + 4, minorLabelY, {
          width: Math.max(20, range.pxPerDay * 7 - 8),
          align: "left",
          lineBreak: false,
        });
    }
    if (x > left) {
      doc
        .strokeColor(showDayLabels ? COLOR.borderStrong : COLOR.border)
        .lineWidth(showDayLabels ? 0.4 : 0.25)
        .moveTo(x, headerBottom + TIMESCALE_MAJOR_HEIGHT)
        .lineTo(x, bodyBottom)
        .stroke();
    }
    weekCursor.setDate(weekCursor.getDate() + 7);
  }

  // ── Individual day lines (only when pxPerDay is large enough to be readable) ──
  // At ≥20px/day, draw a light vertical line for every day. This gives the
  // day-by-day slice pages the same grid appearance as the web Gantt.
  if (showDayLabels) {
    const dayCursor = new Date(range.refStart);
    dayCursor.setHours(0, 0, 0, 0);
    for (let di = 0; di < range.totalDays; di++) {
      const dx = left + di * range.pxPerDay;
      if (dx <= left) { dayCursor.setDate(dayCursor.getDate() + 1); continue; }
      if (dx >= right) break;
      const dow = dayCursor.getDay();
      // Draw the date number in the minor timescale row
      const dayLabel = String(dayCursor.getDate());
      if (range.pxPerDay >= 28 || di % 2 === 0) {
        doc
          .font("Helvetica")
          .fontSize(7)
          .fillColor(dow === 0 || dow === 6 ? COLOR.textMuted : COLOR.text)
          .text(dayLabel, dx, headerBottom + TIMESCALE_MAJOR_HEIGHT + 5, {
            width: range.pxPerDay,
            align: "center",
            lineBreak: false,
          });
      }
      // Thin vertical day divider
      doc
        .strokeColor(COLOR.border)
        .lineWidth(0.2)
        .moveTo(dx, headerBottom + TIMESCALE_MAJOR_HEIGHT)
        .lineTo(dx, bodyBottom)
        .stroke();
      dayCursor.setDate(dayCursor.getDate() + 1);
    }
  }

  // Bottom border below timescale
  doc
    .strokeColor(COLOR.borderStrong)
    .lineWidth(0.5)
    .moveTo(left, timescaleBottom)
    .lineTo(right, timescaleBottom)
    .stroke();

  // Left edge of Gantt / right edge of table — strong vertical divider
  // that runs the full height of the content area so rows and the
  // timescale are cleanly separated by a single visible line.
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
  doc
    .strokeColor(COLOR.today)
    .lineWidth(1.2)
    .moveTo(x, top)
    .lineTo(x, bottom)
    .stroke();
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
  showCriticalPath: boolean
) {
  doc.save();

  for (let i = 0; i < pageRows.length; i++) {
    const task = pageRows[i];
    const rowTop = rowsTop + i * rowH;
    const isAlt = i % 2 === 1;
    const isSummary = task.is_summary;
    const isMilestone = task.is_milestone;
    // Only treat the task as visually-critical when the on-screen
    // Critical Path overlay is enabled. Otherwise paint everything
    // teal — same rule the live Gantt follows.
    const isCritical = showCriticalPath && task.is_critical;

    // Row background. We always paint a base — even non-alt rows —
    // so the row sits on top of the page background instead of letting
    // weekend shading bleed through into the task table.
    doc
      .rect(tableLeft, rowTop, ganttRight - tableLeft, rowH)
      .fill(isAlt ? COLOR.rowAlt : COLOR.rowBg);
    // The Gantt portion of the row should remain transparent over the
    // page background so weekend/holiday columns show through. Repaint
    // just the table rect with the row stripe so only the LEFT pane
    // gets the solid backing.
    doc
      .rect(tableLeft, rowTop, TABLE_WIDTH, rowH)
      .fill(isAlt ? COLOR.rowAlt : COLOR.rowBg);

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
    doc.font(isSummary ? "Helvetica-Bold" : "Helvetica").fontSize(8.5).fillColor(textColor);
    for (const col of TABLE_COLS) {
      const value = cells[col.key] ?? "";
      const padLeft = col.key === "name" ? 4 + indentPx : 4;
      doc.text(value, cx + padLeft, cellY, {
        width: col.width - padLeft - 4,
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
    if (!task.start_at && !task.finish_at) continue;
    const sd = task.start_at ? new Date(task.start_at) : null;
    const fd = task.finish_at ? new Date(task.finish_at) : sd;
    if (!sd && !fd) continue;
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
      // Thin summary bracket bar so container tasks don't overpower leaf bars.
      const sumColor = isCritical ? COLOR.critical : COLOR.summary;
      const summaryHeight = 6;
      const summaryY = by + 3;
      doc
        .roundedRect(cx0, summaryY, cw, summaryHeight, 1)
        .fillColor(sumColor)
        .fill();
      // Down-tick brackets
      doc.fillColor(sumColor);
      doc
        .moveTo(cx0, summaryY + summaryHeight - 1)
        .lineTo(cx0 + 2, summaryY + summaryHeight - 1)
        .lineTo(cx0, summaryY + summaryHeight + 3)
        .closePath()
        .fill();
      doc
        .moveTo(cx1, summaryY + summaryHeight - 1)
        .lineTo(cx1 - 2, summaryY + summaryHeight - 1)
        .lineTo(cx1, summaryY + summaryHeight + 3)
        .closePath()
        .fill();
      // Summary task name — shown to the right of the bracket.
      const sumTextY = summaryY - 1;
      const sumLabelX = cx1 + 5;
      const sumLabelW = ganttRight - sumLabelX - 4;
      if (sumLabelW > 30) {
        doc
          .font("Helvetica-Bold")
          .fontSize(7)
          .fillColor(COLOR.textBright)
          .text(task.name, sumLabelX, sumTextY, {
            width: Math.min(sumLabelW, 200),
            align: "left",
            ellipsis: true,
            lineBreak: false,
          });
      }
    } else {
      // Normal task bar
      const barColor = isCritical ? COLOR.critical : COLOR.bar;
      doc
        .roundedRect(cx0, by, cw, BAR_HEIGHT, 2)
        .fillColor(barColor)
        .fill();
      // Progress fill
      const pct = Math.max(0, Math.min(100, Number(task.percent_complete) || 0));
      if (pct > 0) {
        const pw = Math.min(cw, (cw * pct) / 100);
        doc
          .roundedRect(cx0, by, pw, BAR_HEIGHT, 2)
          .fillColor(COLOR.barProgress)
          .fill();
      }
      // Bar label. Web uses white text on teal/red bars — copy that
      // exactly so a screenshot of the screen and a page of the PDF
      // are visually interchangeable.
      const barTextY = by + (BAR_HEIGHT - 8) / 2;
      if (cw > 80) {
        // Bar wide enough → text inside
        doc
          .font("Helvetica-Bold")
          .fontSize(7.5)
          .fillColor("#FFFFFF")
          .text(task.name, cx0 + 5, barTextY, {
            width: cw - 10,
            align: "left",
            ellipsis: true,
            lineBreak: false,
          });
      } else {
        // Bar too narrow → show name to the right, but only if there is
        // enough space AND the label won't overlap adjacent bars.
        const rightSpace = ganttRight - cx1 - 6;
        if (rightSpace > 40) {
          doc
            .font("Helvetica")
            .fontSize(7.5)
            .fillColor(COLOR.text)
            .text(task.name, cx1 + 4, barTextY, {
              width: Math.min(rightSpace, 180),
              align: "left",
              ellipsis: true,
              lineBreak: false,
            });
        }
      }
    }
  }

  doc.restore();
}

// ── Dependency arrows ──────────────────────────────────────────────────
// Draw FS / SS / FF / SF connectors between tasks the way the on-screen
// Gantt does. We only render arrows where BOTH endpoints land on the
// current page — a half-arrow that vanishes off the bottom looks worse
// than no arrow at all.

const ARROW_HEAD_LEN = 5;
const ARROW_HEAD_WIDTH = 4;
const ELBOW_GAP = 8; // horizontal stub before the elbow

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

    // Anchor edges on each bar: predecessor side is start (S) or finish (F),
    // successor side is start (S) or finish (F). MS-Project conventions:
    //   FS: pred.finish → succ.start
    //   SS: pred.start  → succ.start
    //   FF: pred.finish → succ.finish
    //   SF: pred.start  → succ.finish
    const predFromFinish = linkType === "FS" || linkType === "FF";
    const succToFinish   = linkType === "FF" || linkType === "SF";
    const x1 = predFromFinish ? predBar.x1 : predBar.x0;
    const y1 = predBar.y + predBar.h / 2;
    const x2 = succToFinish ? succBar.x1 : succBar.x0;
    const y2 = succBar.y + succBar.h / 2;

    const isDriving = !!dep.is_driving;
    const isCritPath =
      showCriticalPath && pred.task.is_critical && succ.task.is_critical;
    const stroke = isCritPath ? COLOR.critical : isDriving ? "#94A3B8" : "#5C5C66";
    const opacity = isCritPath || isDriving ? 1 : 0.85;

    doc
      .strokeColor(stroke)
      .fillColor(stroke)
      .lineWidth(0.7)
      .opacity(opacity);

    // Manhattan-style routing — short stub off the predecessor edge,
    // vertical run to the successor's row, short stub into the
    // successor edge. Same approach the on-screen overlay uses.
    const stub = ELBOW_GAP;
    const stubX1 = predFromFinish ? x1 + stub : x1 - stub;
    const stubX2 = succToFinish ? x2 + stub : x2 - stub;

    doc
      .moveTo(x1, y1)
      .lineTo(stubX1, y1)
      .lineTo(stubX1, y2)
      .lineTo(stubX2, y2)
      .lineTo(x2, y2)
      .stroke();

    // Arrow head pointing INTO the successor edge.
    drawArrowHead(doc, x2, y2, succToFinish ? "left" : "right");

    doc.opacity(1);
  }

  doc.restore();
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
