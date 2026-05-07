"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Diamond, Loader2, Search } from "lucide-react";
import { useScheduleBootstrap } from "@/hooks/useSchedule";
import { useHydrated } from "@/hooks/useHydrated";
import { computeWbs, formatGridDate } from "@/lib/grid-helpers";
import {
  computeDateRange,
  generateNonWorkingColumns,
  type GanttDateRange,
  ZOOM_CONFIGS,
} from "@/lib/gantt/timescale";
import { GanttTimescaleHeader } from "@/components/scheduling/gantt/GanttTimescaleHeader";
import { InteractiveGanttRow } from "@/components/scheduling/gantt/InteractiveGanttRow";
import { DependencyOverlay } from "@/components/scheduling/gantt/DependencyOverlay";
import type { Calendar, Dependency, Task, TimescaleLevel } from "@/types";

const GUTTER = 0;
const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_ROW_HEIGHT = 34;
const REPORT_BAR_HEIGHT = 22;
const REPORT_BAR_TOP_OFFSET = 6;
const FIRST_PAGE_ROWS = 30;
const CONTINUATION_PAGE_ROWS = 32;
const REPORT_RIGHT_LABEL_BUFFER = 240;

// Minimum table column width used in print CSS (matches tableWidth lower bound)
const PRINT_TABLE_WIDTH = 292;
const EMBEDDED_REPORT_SHEET_WIDTH = 1560;

type SearchParamsRecord = Record<string, string | string[] | undefined>;

interface ScheduleReportViewProps {
  projectId: string;
  scheduleId: string;
  searchParams: SearchParamsRecord;
}

interface ReportPageModel {
  key: string;
  title: string;
  subtitle: string;
  timescale: TimescaleLevel;
  rows: Task[];
  dateRange: GanttDateRange;
  pxPerDay: number;
  pageNumber: number;
  pageCount: number;
  detail: boolean;
}

interface ComputedRange {
  dateRange: GanttDateRange;
  pxPerDay: number;
}

const TIMESCALE_TITLES: Record<TimescaleLevel, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  quarter: "Quarterly",
};

function getStringParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function parseBoolParam(value: string | string[] | undefined, fallback = false) {
  const next = getStringParam(value).toLowerCase();
  if (!next) return fallback;
  return next === "1" || next === "true" || next === "yes";
}

function parseTaskUids(value: string | string[] | undefined): string[] {
  return getStringParam(value)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function parseTimescale(value: string | string[] | undefined): TimescaleLevel {
  const next = getStringParam(value).toLowerCase();
  if (next === "day" || next === "week" || next === "month" || next === "quarter") {
    return next;
  }
  return "week";
}

function chunkTasks(
  tasks: Task[],
  firstPageSize: number,
  continuationPageSize: number
) {
  const chunks: Task[][] = [];
  let index = 0;
  let size = Math.max(1, firstPageSize);

  while (index < tasks.length) {
    chunks.push(tasks.slice(index, index + size));
    index += size;
    size = Math.max(1, continuationPageSize);
  }

  return chunks;
}

function taskIntersectsWindow(task: Task, start: Date, end: Date) {
  if (!task.start_at && !task.finish_at) return false;
  const taskStart = task.start_at ? new Date(task.start_at) : new Date(task.finish_at!);
  const taskFinish = task.finish_at ? new Date(task.finish_at) : new Date(task.start_at!);
  return taskFinish.getTime() >= start.getTime() && taskStart.getTime() <= end.getTime();
}

function formatRangeLabel(start: Date, end: Date) {
  const startLabel = start.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const endLabel = end.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return `${startLabel} - ${endLabel}`;
}

function getReportDrawableWidth(ganttWidth: number) {
  return Math.max(420, ganttWidth - REPORT_RIGHT_LABEL_BUFFER);
}

function computeOverviewRange(
  tasks: Task[],
  scheduleStart: string,
  ganttWidth: number,
  timescale: TimescaleLevel
): ComputedRange {
  const basePxPerDay = ZOOM_CONFIGS[timescale].pxPerDay;
  const dateRange = computeDateRange(new Date(scheduleStart), tasks, basePxPerDay);
  const totalDays = Math.max(
    1,
    Math.ceil((dateRange.refEnd.getTime() - dateRange.refStart.getTime()) / DAY_MS)
  );
  const drawableWidth = getReportDrawableWidth(ganttWidth);
  const pxPerDay = drawableWidth / totalDays;
  return {
    pxPerDay,
    dateRange: {
      refStart: dateRange.refStart,
      refEnd: dateRange.refEnd,
      totalWidth: Math.ceil(drawableWidth),
    },
  };
}

function computeWindowRange(
  start: Date,
  end: Date,
  ganttWidth: number,
  timescale: TimescaleLevel
): ComputedRange {
  const refStart = new Date(start);
  refStart.setHours(0, 0, 0, 0);
  const refEnd = new Date(end);
  refEnd.setHours(23, 59, 59, 999);
  const totalDays = Math.max(1, Math.ceil((refEnd.getTime() - refStart.getTime()) / DAY_MS));
  const drawableWidth = getReportDrawableWidth(ganttWidth);
  const pxPerDay = drawableWidth / totalDays;
  const totalWidth = Math.ceil(totalDays * pxPerDay);
  return {
    pxPerDay,
    dateRange: { refStart, refEnd, totalWidth },
  };
}

function buildDetailWindows(range: GanttDateRange) {
  const windows: Array<{ start: Date; end: Date }> = [];
  const cursor = new Date(range.refStart);
  cursor.setHours(0, 0, 0, 0);
  while (cursor < range.refEnd) {
    const start = new Date(cursor);
    const end = new Date(cursor);
    end.setDate(end.getDate() + 13);
    end.setHours(23, 59, 59, 999);
    if (end > range.refEnd) end.setTime(range.refEnd.getTime());
    windows.push({ start, end });
    cursor.setDate(cursor.getDate() + 14);
  }
  return windows;
}

function buildReportPages(
  rows: Task[],
  scheduleStart: string,
  timescale: TimescaleLevel,
  detailPages: boolean,
  ganttWidth: number
): ReportPageModel[] {
  if (rows.length === 0) return [];

  const pages: Omit<ReportPageModel, "pageNumber" | "pageCount">[] = [];
  const overview = computeOverviewRange(rows, scheduleStart, ganttWidth, timescale);
  const overviewChunks = chunkTasks(
    rows,
    FIRST_PAGE_ROWS,
    CONTINUATION_PAGE_ROWS
  );

  overviewChunks.forEach((chunk, index) => {
    pages.push({
      key: `overview-${index}`,
      title: `${TIMESCALE_TITLES[timescale].toUpperCase()} REPORT`,
      subtitle: index === 0 ? "Overview" : "Overview continuation",
      timescale,
      rows: chunk,
      dateRange: overview.dateRange,
      pxPerDay: overview.pxPerDay,
      detail: false,
    });
  });

  if (detailPages) {
    const windows = buildDetailWindows(overview.dateRange);
    windows.forEach((window, windowIndex) => {
      const windowRows = rows.filter((task) =>
        taskIntersectsWindow(task, window.start, window.end)
      );
      if (windowRows.length === 0) return;
      const detailRange = computeWindowRange(window.start, window.end, ganttWidth, "day");
      chunkTasks(
        windowRows,
        CONTINUATION_PAGE_ROWS,
        CONTINUATION_PAGE_ROWS
      ).forEach((chunk, chunkIndex) => {
        pages.push({
          key: `detail-${windowIndex}-${chunkIndex}`,
          title: "DAILY REPORT",
          subtitle: `${formatRangeLabel(window.start, window.end)}${
            chunkIndex > 0 ? " • continued" : ""
          }`,
          timescale: "day",
          rows: chunk,
          dateRange: detailRange.dateRange,
          pxPerDay: detailRange.pxPerDay,
          detail: true,
        });
      });
    });
  }

  return pages.map((page, index) => ({
    ...page,
    pageNumber: index + 1,
    pageCount: pages.length,
  }));
}

function buildRowIndexMap(rows: Task[]) {
  return new Map(rows.map((task, index) => [task.task_uid, index]));
}


function iconTint(theme: "light" | "dark") {
  return theme === "light" ? "#0F172A" : "#F4F4F5";
}

function ReportTableRow({
  task,
  allTasks,
  hasChildren,
  isOdd,
  theme,
}: {
  task: Task;
  allTasks: Task[];
  hasChildren: boolean;
  isOdd: boolean;
  theme: "light" | "dark";
}) {
  const isSummary = task.is_summary || hasChildren;
  const indent = Math.max(0, task.outline_level) * 14;
  const textColor = isSummary
    ? "var(--text-bright)"
    : "var(--text-primary)";
  const rowBackground = isSummary
    ? "var(--sched-summary)"
    : isOdd
    ? "var(--bg-grid-alt)"
    : "var(--bg-grid)";

  return (
    <div
      className="schedule-report-table-row"
      style={{
        display: "grid",
        gridTemplateColumns: "34px 48px minmax(0, 1fr)",
        minHeight: REPORT_ROW_HEIGHT,
        alignItems: "center",
        background: rowBackground,
      }}
    >
      <div
        style={{
          padding: "0 10px",
          color: "var(--text-tertiary)",
          fontSize: 12,
          textAlign: "right",
        }}
      >
        {task.display_id}
      </div>
      <div
        style={{
          padding: "0 8px",
          color: "var(--text-tertiary)",
          fontSize: 12,
        }}
      >
        {computeWbs(task.task_uid, allTasks)}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          padding: "0 12px",
          paddingLeft: 12 + indent,
          color: textColor,
          fontSize: 13,
          fontWeight: isSummary ? 700 : 500,
        }}
      >
        {isSummary ? (
          <ChevronDown
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--brand-teal)" }}
          />
        ) : null}
        {task.is_permit_inspection ? (
          <Search
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--gantt-inspection)" }}
          />
        ) : null}
        {task.is_milestone ? (
          <Diamond
            className="h-3.5 w-3.5 shrink-0"
            fill="var(--gantt-milestone)"
            style={{ color: "var(--gantt-milestone)" }}
          />
        ) : null}
        <span
          style={{
            display: "block",
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            color: textColor,
          }}
          title={task.name}
        >
          {task.name}
        </span>
      </div>
    </div>
  );
}

export function ScheduleReportView({
  projectId,
  scheduleId,
  searchParams,
}: ScheduleReportViewProps) {
  const refreshToken = getStringParam(searchParams._ts);
  const bootstrapQuery = useScheduleBootstrap(projectId, scheduleId, refreshToken);
  const hydrated = useHydrated();
  // Default to A3-landscape-width so the gantt fills the print page on first render
  const [viewportWidth, setViewportWidth] = useState(1600);

  const theme = getStringParam(searchParams.theme) === "light" ? "light" : "dark";
  const embedded = parseBoolParam(searchParams.embed, false);
  const timescale = parseTimescale(searchParams.timescale);
  const scopeLabel = getStringParam(searchParams.scope_label) || "Current view";
  const detailPages = parseBoolParam(searchParams.detail_pages);
  const showCriticalPath = parseBoolParam(searchParams.show_critical_path);
  const previewPages = Math.max(
    0,
    Number.parseInt(getStringParam(searchParams.preview_pages) || "0", 10) || 0
  );
  const taskUids = useMemo(() => parseTaskUids(searchParams.task_uids), [searchParams.task_uids]);
  const autoPrint = parseBoolParam(searchParams.autoprint);
  const generatedAt = getStringParam(searchParams.generated_at);
  const generatedAtLabel = getStringParam(searchParams.generated_label) || generatedAt;

  useEffect(() => {
    if (!hydrated) return;
    const update = () => {
      setViewportWidth(window.innerWidth);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [hydrated]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.body.dataset.theme = theme;
    document.body.style.background =
      theme === "light" ? "#F4F7FA" : "#0F1115";
  }, [theme]);

  const schedule = bootstrapQuery.data?.schedule ?? null;
  const calendars = bootstrapQuery.data?.calendars ?? [];
  const allTasks = bootstrapQuery.data?.tasks ?? [];
  const allDependencies = bootstrapQuery.data?.dependencies ?? [];

  const includedTaskUidSet = useMemo(
    () => (taskUids.length > 0 ? new Set(taskUids) : null),
    [taskUids]
  );
  const reportTasks = useMemo(() => {
    const rows = allTasks
      .filter((task) => !task.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);
    if (!includedTaskUidSet) return rows;
    return rows.filter((task) => includedTaskUidSet.has(task.task_uid));
  }, [allTasks, includedTaskUidSet]);

  const reportDependencies = useMemo(() => {
    if (!includedTaskUidSet) return allDependencies;
    return allDependencies.filter(
      (dependency) =>
        includedTaskUidSet.has(dependency.predecessor_task_uid) &&
        includedTaskUidSet.has(dependency.successor_task_uid)
    );
  }, [allDependencies, includedTaskUidSet]);

  const childrenSet = useMemo(() => {
    const set = new Set<string>();
    allTasks.forEach((task) => {
      if (task.parent_id) set.add(task.parent_id);
    });
    return set;
  }, [allTasks]);

  const taskMap = useMemo(
    () => new Map(reportTasks.map((task) => [task.task_uid, task])),
    [reportTasks]
  );
  const calendarsById = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar])),
    [calendars]
  );
  const defaultCalendar = useMemo(
    () =>
      schedule?.default_calendar_id
        ? calendarsById.get(schedule.default_calendar_id) ?? null
        : calendars.find((calendar) => calendar.is_default) ?? null,
    [calendars, calendarsById, schedule?.default_calendar_id]
  );
  const sheetWidth = useMemo(() => {
    if (embedded) return EMBEDDED_REPORT_SHEET_WIDTH;
    const horizontalPadding = 40;
    // Stable near-A3 landscape canvas without tying print output to the user's screen.
    return Math.max(1200, Math.min(1600, viewportWidth - horizontalPadding));
  }, [embedded, viewportWidth]);
  const tableWidth = useMemo(
    () => Math.max(292, Math.min(344, Math.round(sheetWidth * 0.235))),
    [sheetWidth]
  );
  const ganttWidth = useMemo(
    () => Math.max(560, sheetWidth - tableWidth - GUTTER),
    [sheetWidth, tableWidth]
  );
  const pages = useMemo(
    () =>
      schedule
        ? buildReportPages(
            reportTasks,
            schedule.project_start_date,
            timescale,
            detailPages,
            ganttWidth
          )
        : [],
    [detailPages, ganttWidth, reportTasks, schedule, timescale]
  );

  useEffect(() => {
    if (!autoPrint || !pages.length || bootstrapQuery.isLoading) return;
    const timer = window.setTimeout(() => window.print(), 900);
    return () => window.clearTimeout(timer);
  }, [autoPrint, bootstrapQuery.isLoading, pages.length]);

  useEffect(() => {
    if (!pages.length) return;
    try {
      window.parent?.postMessage(
        { type: "structum-schedule-report-ready", scheduleId },
        window.location.origin
      );
    } catch {
      // Preview remains fully usable even when postMessage is blocked.
    }
  }, [pages.length, scheduleId]);

  if (!hydrated || bootstrapQuery.isLoading || !schedule) {
    return (
      <div
        data-theme={theme}
        className="schedule-report-root"
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: embedded ? "var(--bg-editor)" : theme === "light" ? "#F4F7FA" : "#0F1115",
          color: "var(--text-primary)",
        }}
      >
        <div className="flex items-center gap-3 rounded-xl px-5 py-4">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--brand-teal)" }} />
          <span className="text-sm font-medium">Preparing printable report…</span>
        </div>
        <style jsx global>{`
          @page {
            size: A3 landscape;
            margin: 10mm;
          }
        `}</style>
      </div>
    );
  }

  if (bootstrapQuery.error) {
    return (
      <div
        data-theme={theme}
        className="schedule-report-root"
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--bg-editor)",
          color: "var(--text-primary)",
          padding: 24,
        }}
      >
        <div
          style={{
            maxWidth: 560,
            border: "1px solid var(--border-default)",
            borderRadius: 18,
            background: "var(--bg-panel)",
            padding: 24,
          }}
        >
          <div className="text-lg font-semibold">Failed to load printable report</div>
          <div className="mt-2 text-sm" style={{ color: "var(--text-secondary)" }}>
            {(bootstrapQuery.error as Error).message}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-theme={theme}
      className="schedule-report-root"
      style={{
        minHeight: "100vh",
        background: embedded ? "var(--bg-editor)" : theme === "light" ? "#F4F7FA" : "#0F1115",
        padding: embedded ? "0" : "20px 20px 36px",
      }}
    >
      {pages.map((page, pageIndex) => {
        const rowIndexMap = buildRowIndexMap(page.rows);
        const totalHeight = page.rows.length * REPORT_ROW_HEIGHT;
        const reportCanvasWidth = Math.max(
          page.dateRange.totalWidth + REPORT_RIGHT_LABEL_BUFFER,
          ganttWidth
        ) + 2;
        const renderDateRange = {
          ...page.dateRange,
          totalWidth: reportCanvasWidth,
        };
        const nonWorkingColumns = generateNonWorkingColumns(
          page.dateRange,
          page.pxPerDay,
          defaultCalendar
        );
        return (
          <section
            key={page.key}
            className="schedule-report-sheet"
            data-preview-hidden={embedded && previewPages > 0 && pageIndex >= previewPages ? "true" : "false"}
            style={{
              width: sheetWidth,
              margin: embedded ? "0" : "0 auto 22px",
              padding: embedded ? 0 : 14,
              paddingTop: embedded ? 0 : page.pageNumber === 1 ? 18 : 14,
              background: embedded ? "var(--bg-editor)" : "var(--bg-panel)",
              border: embedded ? "0" : "1px solid var(--border-default)",
              borderRadius: embedded ? 0 : 8,
              boxShadow:
                embedded
                  ? "none"
                  : theme === "light"
                  ? "0 20px 48px rgba(15,23,42,0.10)"
                  : "0 20px 48px rgba(0,0,0,0.38)",
              boxSizing: "border-box",
            }}
          >
            <header
              className="schedule-report-header"
              style={{
                display: page.pageNumber === 1 ? "flex" : "none",
                alignItems: "flex-start",
                justifyContent: "space-between",
                gap: 16,
                borderBottom: "1px solid var(--border-default)",
                paddingBottom: 12,
                marginBottom: 12,
              }}
            >
              <div>
                <div
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    color: "var(--text-bright)",
                    letterSpacing: "-0.01em",
                  }}
                >
                  {schedule.name}
                </div>
                <div
                  style={{
                    marginTop: 4,
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    color: "var(--text-secondary)",
                  }}
                >
                  <span>{page.subtitle}</span>
                  <span style={{ opacity: 0.35, fontSize: 10 }}>•</span>
                  <span>{scopeLabel}</span>
                  <span style={{ opacity: 0.35, fontSize: 10 }}>•</span>
                  <span>
                    Page {page.pageNumber} of {page.pageCount}
                  </span>
                  <span style={{ opacity: 0.35, fontSize: 10 }}>•</span>
                  <span>Generated {generatedAtLabel}</span>
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    borderRadius: 999,
                    padding: "5px 11px",
                    background: "rgba(45,189,182,0.14)",
                    color: "var(--brand-teal)",
                    fontSize: 10,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    whiteSpace: "nowrap",
                  }}
                >
                  {page.title}
                </span>
                <span
                  style={{
                    width: 1,
                    height: 16,
                    background: "var(--border-default)",
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 800,
                    color: "var(--brand-teal)",
                    letterSpacing: "0.1em",
                    whiteSpace: "nowrap",
                  }}
                >
                  STRUCTUM
                </span>
              </div>
            </header>

            <div
              className="schedule-report-grid"
              style={{
                display: "grid",
                gridTemplateColumns: `${tableWidth}px ${ganttWidth}px`,
                gap: GUTTER,
                alignItems: "stretch",
                border: "1px solid var(--border-default)",
                borderRadius: 6,
                overflow: "hidden",
                background: "var(--bg-grid)",
              }}
            >
              <div
                className="schedule-report-table-side"
                style={{
                  overflow: "hidden",
                  background: "var(--bg-grid)",
                  borderRight: "1px solid var(--border-default)",
                }}
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "34px 48px minmax(0, 1fr)",
                    alignItems: "center",
                    minHeight: 48,
                    background: "var(--bg-grid-header)",
                    borderBottom: "1px solid var(--grid-header-border)",
                    color: "var(--text-secondary)",
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  <div style={{ padding: "0 10px", textAlign: "right" }}>ID</div>
                  <div style={{ padding: "0 8px" }}>WBS</div>
                  <div style={{ padding: "0 12px" }}>Task Name</div>
                </div>
                <div>
                  {page.rows.map((task, index) => (
                    <ReportTableRow
                      key={task.task_uid}
                      task={task}
                      allTasks={allTasks}
                      hasChildren={childrenSet.has(task.task_uid)}
                      isOdd={index % 2 === 1}
                      theme={theme}
                    />
                  ))}
                </div>
              </div>

              <div
                className="schedule-report-gantt-side"
                style={{
                  overflowX: embedded ? "auto" : "hidden",
                  overflowY: "hidden",
                  background: "var(--bg-grid)",
                }}
              >
                <div
                  className="scheduler-gantt-header"
                  style={{ width: reportCanvasWidth, minWidth: reportCanvasWidth }}
                >
                  <GanttTimescaleHeader
                    dateRange={renderDateRange}
                    zoom={page.timescale}
                    scrollLeft={0}
                    viewportWidth={reportCanvasWidth}
                    calendar={defaultCalendar}
                  />
                </div>

                <div
                  className="scheduler-gantt-body"
                  style={{
                    position: "relative",
                    width: reportCanvasWidth,
                    height: totalHeight,
                    // In print the flex layout stretches this container,
                    // so min-height lets it fill the remaining page height.
                    minHeight: totalHeight,
                    minWidth: reportCanvasWidth,
                    overflow: "hidden",
                    background: "var(--bg-editor)",
                  }}
                >
                  {/* ── Row backgrounds (zebra striping + summary tint) ── */}
                  {page.rows.map((task, index) => (
                    <div
                      key={`${page.key}-row-bg-${task.task_uid}`}
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: index * REPORT_ROW_HEIGHT,
                        height: REPORT_ROW_HEIGHT,
                        background:
                          task.is_summary || childrenSet.has(task.task_uid)
                            ? "var(--sched-summary)"
                            : index % 2 === 1
                            ? "var(--bg-grid-alt)"
                            : "transparent",
                      }}
                    />
                  ))}

                  {/* ── Non-working column overlays (rendered AFTER row backgrounds
                      so they composite on top of zebra stripes and summary rows).
                      Opacity is intentionally higher than on-screen so the shading
                      reads clearly even over alternating row colours. ── */}
                  {nonWorkingColumns.map((col, index) => (
                    <div
                      key={`${page.key}-nw-${index}`}
                      style={{
                        position: "absolute",
                        left: col.x,
                        top: 0,
                        width: col.width,
                        height: totalHeight,
                        background:
                          col.reason === "holiday" || col.reason === "exception"
                            ? "repeating-linear-gradient(180deg, rgba(248,113,113,0.12) 0px, rgba(248,113,113,0.12) 36px, rgba(248,113,113,0.06) 36px, rgba(248,113,113,0.06) 72px)"
                            : "repeating-linear-gradient(180deg, var(--gantt-nonworking-a) 0px, var(--gantt-nonworking-a) 36px, var(--gantt-nonworking-b) 36px, var(--gantt-nonworking-b) 72px)",
                        pointerEvents: "none",
                        zIndex: 1,
                      }}
                    />
                  ))}

                  {page.rows.map((_, index) => (
                    <div
                      key={`${page.key}-hline-${index}`}
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: (index + 1) * REPORT_ROW_HEIGHT - 1,
                        height: 1,
                        background: "var(--sched-grid-line-soft)",
                        pointerEvents: "none",
                        zIndex: 1,
                      }}
                    />
                  ))}

                  {/* Dependency lines */}
                  <div style={{ position: "absolute", inset: 0, zIndex: 2, pointerEvents: "none" }}>
                    <DependencyOverlay
                      dependencies={reportDependencies}
                      tasks={page.rows}
                      taskMap={taskMap}
                      dateRange={renderDateRange}
                      pxPerDay={page.pxPerDay}
                      rowIndexMap={rowIndexMap}
                      totalHeight={totalHeight}
                      totalWidth={reportCanvasWidth}
                      showCriticalPath={showCriticalPath}
                      rowHeight={REPORT_ROW_HEIGHT}
                      barHeight={REPORT_BAR_HEIGHT}
                      barTopOffset={REPORT_BAR_TOP_OFFSET}
                    />
                  </div>

                  {page.rows.map((task, index) => (
                    <div
                      key={`${page.key}-task-${task.task_uid}`}
                      style={{
                        position: "absolute",
                        left: 0,
                        top: index * REPORT_ROW_HEIGHT,
                        width: reportCanvasWidth,
                        height: REPORT_ROW_HEIGHT,
                        zIndex: 2,
                      }}
                    >
                      <InteractiveGanttRow
                        task={task}
                        dateRange={renderDateRange}
                        pxPerDay={page.pxPerDay}
                        isSelected={false}
                        isCritical={showCriticalPath && task.is_critical}
                        hasChildren={childrenSet.has(task.task_uid)}
                        dragState={null}
                        isConnectorDragging={false}
                        calendarData={
                          task.calendar_id
                            ? calendarsById.get(task.calendar_id) ?? defaultCalendar ?? null
                            : defaultCalendar ?? null
                        }
                        rowHeight={REPORT_ROW_HEIGHT}
                        barHeight={REPORT_BAR_HEIGHT}
                        barTopOffset={REPORT_BAR_TOP_OFFSET}
                        onSelect={() => {}}
                        onDragStart={() => {}}
                        onConnectorDragStart={() => {}}
                        onConnectorDrop={() => {}}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        );
      })}

      <style jsx global>{`
        @page {
          size: A3 landscape;
          margin: 5mm;
        }

        @media screen {
          .schedule-report-sheet[data-preview-hidden="true"] {
            display: none !important;
          }
        }

        /* Force all background colours / images to print */
        *,
        .schedule-report-root,
        .schedule-report-root * {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
          color-adjust: exact !important;
        }

        @media print {
          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            /* Use the exact editor canvas colour so any empty page area
               blends seamlessly instead of appearing as a harsh black band. */
            background: ${theme === "light" ? "#FFFFFF" : "#1E1E22"} !important;
          }

          /* ── Root wrapper ── */
          .schedule-report-root {
            padding: 0 !important;
            /* Match body — no jarring colour step between root and page */
            background: ${theme === "light" ? "#FFFFFF" : "#1E1E22"} !important;
            min-height: 0 !important;
          }

          /* ── Each page sheet prints as a self-contained page block ── */
          .schedule-report-sheet {
            width: 100% !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 6px !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            border: 0 !important;
            display: block !important;
            /* Match page bg so empty area below content is seamless */
            background: ${
              theme === "light" ? "#FFFFFF" : "#1E1E22"
            } !important;
            break-before: page;
            page-break-before: always;
            break-inside: avoid;
            page-break-inside: avoid;
            overflow: visible !important;
          }

          /* First sheet does NOT force a blank first page */
          .schedule-report-sheet:first-child {
            break-before: auto;
            page-break-before: auto;
          }

          /* Last sheet — let browser decide when to end */
          .schedule-report-sheet:last-child {
            break-after: auto;
            page-break-after: auto;
          }

          /* ── Hide header on every page EXCEPT the first ── */
          .schedule-report-sheet:not(:first-child) .schedule-report-header {
            display: none !important;
          }

          /* ── Gantt grid: full-width gantt column + clean border ── */
          .schedule-report-grid {
            grid-template-columns: ${PRINT_TABLE_WIDTH}px 1fr !important;
            border: 1px solid ${
              theme === "light" ? "#E2E8F0" : "#353539"
            } !important;
            border-radius: 0 !important;
            min-height: 0 !important;
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }

          /* ── Gantt header/body stretch to fill available width ── */
          .scheduler-gantt-header,
          .scheduler-gantt-body {
            width: 100% !important;
            overflow: visible !important;
          }

          .schedule-report-table-side,
          .schedule-report-gantt-side {
            overflow: visible !important;
          }
        }
      `}</style>
    </div>
  );
}
