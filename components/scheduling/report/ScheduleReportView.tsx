"use client";

import { useEffect, useMemo } from "react";
import { Activity, ChevronDown, Diamond, Loader2, Search } from "lucide-react";
import { useScheduleBootstrap } from "@/hooks/useSchedule";
import { useHydrated } from "@/hooks/useHydrated";
import { displayTaskName, formatGridDate } from "@/lib/grid-helpers";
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
const REPORT_ROW_HEIGHT = 32;
const REPORT_BAR_HEIGHT = 20;
const REPORT_BAR_TOP_OFFSET = 6;
const FIRST_PAGE_ROWS = 32;
const CONTINUATION_PAGE_ROWS = 34;
// Minimum table column width used in print CSS (matches tableWidth lower bound)
const PRINT_TABLE_WIDTH = 220;
const EMBEDDED_REPORT_SHEET_WIDTH = 1800;
const PRINT_REPORT_SHEET_WIDTH = 1800;
const REPORT_GRID_ID_WIDTH = 30;

type SearchParamsRecord = Record<string, string | string[] | undefined>;

interface ReportHealth {
  score: number;
  band: "healthy" | "risk" | "trouble";
  bandLabel: string;
  totalLeafTasks: number;
  criticalCount: number;
  negativeFloatCount: number;
  overdueCount: number;
  deadlineRiskCount: number;
}

function computeReportHealth(tasks: Task[]): ReportHealth {
  const now = Date.now();
  const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
  let criticalCount = 0;
  let negativeFloatCount = 0;
  let overdueCount = 0;
  let deadlineRiskCount = 0;
  let leaves = 0;
  for (const t of tasks) {
    if (t.is_summary) continue;
    leaves++;
    if (t.is_critical) criticalCount++;
    if ((t.total_float_min ?? 0) < 0) negativeFloatCount++;
    if (
      t.finish_at &&
      new Date(t.finish_at).getTime() < now &&
      (t.percent_complete ?? 0) < 100
    ) {
      overdueCount++;
    }
    if (t.deadline) {
      const dl = new Date(t.deadline).getTime();
      const fin = t.finish_at ? new Date(t.finish_at).getTime() : null;
      if (fin && fin > dl - FIVE_DAYS_MS) deadlineRiskCount++;
    }
  }
  const rawScore = 100 - overdueCount * 8 - negativeFloatCount * 5 - deadlineRiskCount * 3;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const band: ReportHealth["band"] = score >= 85 ? "healthy" : score >= 60 ? "risk" : "trouble";
  const bandLabel = band === "healthy" ? "Healthy" : band === "risk" ? "At risk" : "In trouble";
  return {
    score,
    band,
    bandLabel,
    totalLeafTasks: leaves,
    criticalCount,
    negativeFloatCount,
    overdueCount,
    deadlineRiskCount,
  };
}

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

const WORKWEEK_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const WORKWEEK_LABELS: Record<(typeof WORKWEEK_KEYS)[number], string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

function formatWorkingHoursSummary(calendar: Calendar | null) {
  if (!calendar) return "";
  const groups = new Map<string, string[]>();
  for (const key of WORKWEEK_KEYS) {
    const windows = calendar.workweek[key] ?? [];
    if (windows.length === 0) continue;
    const windowText = windows.map(([start, end]) => `${start}-${end}`).join(", ");
    groups.set(windowText, [...(groups.get(windowText) ?? []), WORKWEEK_LABELS[key]]);
  }
  const daySummary = Array.from(groups.entries())
    .map(([windows, days]) => `${compactDayLabels(days)} ${windows}`)
    .join("; ");
  const timezone = calendar.timezone ? ` ${calendar.timezone}` : "";
  return `${calendar.name}: ${calendar.hours_per_day}h/day${timezone}${
    daySummary ? ` - ${daySummary}` : " - no standard working days"
  }`;
}

function compactDayLabels(days: string[]) {
  const order = WORKWEEK_KEYS.map((key) => WORKWEEK_LABELS[key]);
  const indexes = days
    .map((day) => order.indexOf(day))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b);
  if (indexes.length <= 1) return days.join(", ");

  const parts: string[] = [];
  let start = indexes[0];
  let prev = indexes[0];
  for (const index of indexes.slice(1)) {
    if (index === prev + 1) {
      prev = index;
      continue;
    }
    parts.push(start === prev ? order[start] : `${order[start]}-${order[prev]}`);
    start = index;
    prev = index;
  }
  parts.push(start === prev ? order[start] : `${order[start]}-${order[prev]}`);
  return parts.join(", ");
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

function getReportTimelineWidth(ganttWidth: number) {
  return Math.max(420, ganttWidth);
}

function computeOverviewRange(
  tasks: Task[],
  scheduleStart: string,
  ganttWidth: number,
  timescale: TimescaleLevel
): ComputedRange {
  const basePxPerDay = ZOOM_CONFIGS[timescale].pxPerDay;
  const dateRange = computeDateRange(new Date(scheduleStart), tasks, basePxPerDay);
  // Reports need a little right-side breathing room because task labels sit
  // outside short bars, and print/PDF clipping is less forgiving than the web
  // scroller. Keep it modest so we do not reintroduce blank report space.
  if (timescale === "day" || timescale === "week") {
    dateRange.refEnd = new Date(dateRange.refEnd);
    dateRange.refEnd.setDate(dateRange.refEnd.getDate() + (timescale === "day" ? 10 : 7));
    dateRange.refEnd.setHours(23, 59, 59, 999);
  }
  const totalDays = Math.max(
    1,
    Math.ceil((dateRange.refEnd.getTime() - dateRange.refStart.getTime()) / DAY_MS)
  );
  const timelineWidth = getReportTimelineWidth(ganttWidth);
  const pxPerDay = timelineWidth / totalDays;
  return {
    pxPerDay,
    dateRange: {
      refStart: dateRange.refStart,
      refEnd: dateRange.refEnd,
      totalWidth: Math.ceil(timelineWidth),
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
  const timelineWidth = getReportTimelineWidth(ganttWidth);
  const pxPerDay = timelineWidth / totalDays;
  const totalWidth = Math.ceil(timelineWidth);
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
        gridTemplateColumns: `${REPORT_GRID_ID_WIDTH}px minmax(0, 1fr)`,
        minHeight: REPORT_ROW_HEIGHT,
        alignItems: "center",
        background: rowBackground,
      }}
    >
      <div
        style={{
          padding: "0 6px",
          color: "var(--text-tertiary)",
          fontSize: 12,
          textAlign: "right",
        }}
      >
        {task.display_id}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          padding: "0 10px",
          paddingLeft: 10 + indent,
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
          title={displayTaskName(task)}
        >
          {/* FEATURE: append "(Inspection)" suffix for permit-inspection
              tasks via the shared displayTaskName helper so the report
              and the live grid stay in sync. */}
          {displayTaskName(task)}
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
  const theme = getStringParam(searchParams.theme) === "light" ? "light" : "dark";
  const embedded = parseBoolParam(searchParams.embed, false);
  const timescale = parseTimescale(searchParams.timescale);
  const scopeLabel = getStringParam(searchParams.scope_label) || "Current view";
  const detailPages = parseBoolParam(searchParams.detail_pages);
  const showCriticalPath = parseBoolParam(searchParams.show_critical_path);
  const showWorkingHours = parseBoolParam(searchParams.show_working_hours);
  const includeHealth = parseBoolParam(searchParams.include_health);
  const showLogo = parseBoolParam(searchParams.show_logo);
  const specialNotes = getStringParam(searchParams.special_notes);
  const previewPages = Math.max(
    0,
    Number.parseInt(getStringParam(searchParams.preview_pages) || "0", 10) || 0
  );
  const taskUids = useMemo(() => parseTaskUids(searchParams.task_uids), [searchParams.task_uids]);
  const autoPrint = parseBoolParam(searchParams.autoprint);
  const generatedAt = getStringParam(searchParams.generated_at);
  const generatedAtLabel = getStringParam(searchParams.generated_label) || generatedAt;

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
  const workingHoursSummary = useMemo(
    () => (showWorkingHours ? formatWorkingHoursSummary(defaultCalendar) : ""),
    [defaultCalendar, showWorkingHours]
  );
  const healthBreakdown = useMemo(
    () => (includeHealth ? computeReportHealth(reportTasks) : null),
    [includeHealth, reportTasks]
  );
  const sheetWidth = useMemo(() => {
    if (embedded) return EMBEDDED_REPORT_SHEET_WIDTH;
    return PRINT_REPORT_SHEET_WIDTH;
  }, [embedded]);
  const tableWidth = useMemo(
    () => Math.max(220, Math.min(260, Math.round(sheetWidth * 0.15))),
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
        const ganttViewportWidth = ganttWidth;
        const totalDays = Math.max(
          1,
          Math.ceil(
            (page.dateRange.refEnd.getTime() - page.dateRange.refStart.getTime()) /
              DAY_MS
          )
        );
        const timelineWidth = Math.max(420, ganttViewportWidth);
        const renderPxPerDay = timelineWidth / totalDays;
        const renderDateRange: GanttDateRange = {
          ...page.dateRange,
          totalWidth: Math.ceil(timelineWidth),
        };
        const reportCanvasWidth = timelineWidth;
        const nonWorkingColumns = generateNonWorkingColumns(
          renderDateRange,
          renderPxPerDay,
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
                display: page.pageNumber === 1 ? "block" : "none",
                borderBottom: "1px solid var(--border-default)",
                paddingBottom: 10,
                marginBottom: 12,
              }}
            >
              {/* Row 1: project name (left) + report buttons (right) */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
                <div
                  style={{
                    fontSize: 17,
                    fontWeight: 700,
                    color: "var(--text-bright)",
                    letterSpacing: "-0.01em",
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {schedule.name}
                </div>

                {/* Right: Daily Report (outlined) + Structum (teal filled with logo) */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  {/* Daily Report outlined button */}
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "5px 11px",
                      border: `1px solid ${theme === "light" ? "#CBD5E1" : "rgba(255,255,255,0.18)"}`,
                      borderRadius: 6,
                      background: "transparent",
                      color: "var(--text-primary)",
                      fontSize: 11,
                      fontWeight: 500,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0 }}>
                      <rect x="1.5" y="1" width="9" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4"/>
                      <path d="M3.5 4h5M3.5 6h5M3.5 8h3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                    </svg>
                    {page.title === "DAILY REPORT" ? "Daily Report"
                      : page.title === "WEEKLY REPORT" ? "Weekly Report"
                      : page.title === "MONTHLY REPORT" ? "Monthly Report"
                      : page.title === "QUARTERLY REPORT" ? "Quarterly Report"
                      : page.title}
                  </span>

                  {/* Structum teal filled button with logo */}
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "5px 11px",
                      borderRadius: 6,
                      background: "var(--brand-teal, #2DBDB6)",
                      border: "1px solid rgba(45,189,182,0.4)",
                      color: "#0A1A1A",
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: "0.04em",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/sc-logo.png`}
                      alt=""
                      style={{ height: 14, width: "auto", objectFit: "contain", display: "block", filter: "brightness(0)" }}
                    />
                    STRUCTUM
                  </span>
                </div>
              </div>

              {/* Row 2: subtitle · scope · page · generated */}
              <div
                style={{
                  marginTop: 4,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                }}
              >
                <span>{page.subtitle}</span>
                <span style={{ opacity: 0.35, fontSize: 9 }}>·</span>
                <span>{scopeLabel}</span>
                <span style={{ opacity: 0.35, fontSize: 9 }}>·</span>
                <span>Page {page.pageNumber} of {page.pageCount}</span>
                <span style={{ opacity: 0.35, fontSize: 9 }}>·</span>
                <span>Generated {generatedAtLabel}</span>
              </div>

              {/* Row 3: health badge + metric pills (mature colors, rounded-md) */}
              {healthBreakdown ? (() => {
                const isHealthy = healthBreakdown.band === "healthy";
                const isTrouble = healthBreakdown.band === "trouble";

                const badgeBg  = isHealthy ? (theme === "light" ? "#F0FAF0" : "rgba(34,197,94,0.10)")
                               : isTrouble ? (theme === "light" ? "#FEF2F2" : "rgba(239,68,68,0.10)")
                               :             (theme === "light" ? "#FFF8F0" : "rgba(245,158,11,0.10)");
                const badgeBorder = isHealthy ? (theme === "light" ? "#86EFAC" : "rgba(34,197,94,0.28)")
                                  : isTrouble ? (theme === "light" ? "#FCA5A5" : "rgba(239,68,68,0.28)")
                                  :             (theme === "light" ? "#FCD34D" : "rgba(245,158,11,0.28)");
                const badgeText = isHealthy ? "#166534" : isTrouble ? "#991B1B" : "#92400E";
                const dotColor  = isHealthy ? "#22C55E" : isTrouble ? "#DC2626" : "#D97706";

                const metricPill = (value: number, label: string, ratioLabel?: string) => {
                  const isZero = value === 0;
                  const bg   = isZero
                    ? (theme === "light" ? "#F0FAF0" : "rgba(34,197,94,0.09)")
                    : (theme === "light" ? "#FFF8F0" : "rgba(245,158,11,0.10)");
                  const border = isZero
                    ? (theme === "light" ? "#86EFAC" : "rgba(34,197,94,0.22)")
                    : (theme === "light" ? "#FCD34D" : "rgba(245,158,11,0.25)");
                  const txt  = isZero
                    ? (theme === "light" ? "#166534" : "#86EFAC")
                    : (theme === "light" ? "#78350F" : "#FCD34D");
                  return (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "3px 8px",
                        borderRadius: 5,  /* rounded-md, not pill */
                        border: `1px solid ${border}`,
                        background: bg,
                        fontSize: 11,
                        fontWeight: 600,
                        color: txt,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {label} <strong style={{ fontWeight: 700 }}>{ratioLabel ?? String(value)}</strong>
                    </span>
                  );
                };

                return (
                  <div
                    style={{
                      marginTop: 8,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    {/* Health badge — rounded-md */}
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "4px 10px",
                        borderRadius: 5,
                        background: badgeBg,
                        border: `1px solid ${badgeBorder}`,
                        fontSize: 11,
                        fontWeight: 700,
                        color: badgeText,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: dotColor, flexShrink: 0, display: "inline-block" }} />
                      Health {healthBreakdown.score}% — {healthBreakdown.bandLabel}
                    </span>

                    {/* Thin divider after health badge */}
                    <span style={{ width: 1, height: 14, background: "var(--border-default)", flexShrink: 0 }} />

                    {metricPill(healthBreakdown.overdueCount, "Overdue")}
                    {metricPill(healthBreakdown.negativeFloatCount, "Negative float")}
                    {metricPill(healthBreakdown.deadlineRiskCount, "Deadline risk")}
                    {metricPill(
                      healthBreakdown.criticalCount,
                      "Critical",
                      `${healthBreakdown.criticalCount} / ${healthBreakdown.totalLeafTasks}`
                    )}
                  </div>
                );
              })() : null}

              {/* Row 4: working hours — own row, small muted */}
              {workingHoursSummary ? (
                <div
                  style={{
                    marginTop: 6,
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    lineHeight: 1.4,
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, opacity: 0.5 }}>
                    <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.2"/>
                    <path d="M6 3.5V6l1.5 1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                  </svg>
                  {workingHoursSummary}
                </div>
              ) : null}
            </header>

            <div
              className="schedule-report-grid"
              style={{
                display: "grid",
                gridTemplateColumns: `${tableWidth}px ${ganttViewportWidth}px`,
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
                    gridTemplateColumns: `${REPORT_GRID_ID_WIDTH}px minmax(0, 1fr)`,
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
                  <div style={{ padding: "0 6px", textAlign: "right" }}>ID</div>
                  <div style={{ padding: "0 10px" }}>Task Name</div>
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
                  scrollbarGutter: embedded ? "stable both-edges" : undefined,
                  overscrollBehaviorX: "contain",
                }}
              >
                <div
                  className="schedule-report-gantt-canvas"
                  style={{
                    width: reportCanvasWidth,
                    minWidth: reportCanvasWidth,
                  }}
                >
                <div
                  className="scheduler-gantt-header"
                  style={{ width: timelineWidth, minWidth: timelineWidth }}
                >
                  <GanttTimescaleHeader
                    dateRange={renderDateRange}
                    zoom={page.timescale}
                    scrollLeft={0}
                    viewportWidth={timelineWidth}
                    pxPerDayOverride={renderPxPerDay}
                    compactDayLabels={page.timescale === "day"}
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

                  {/* ── Non-working column hint (very subtle) ──
                      Per client request, do NOT paint a heavy grey
                      vertical stripe behind the bars — it looked ugly
                      and competed with the bar colour for attention.
                      Instead we paint the very lightest possible tint
                      (light theme) or a barely-darker shade (dark
                      theme) so the user gets a quiet visual reference
                      WITHOUT a hard rectangle. The actual visual
                      "break" is communicated by the bars themselves
                      via `buildBarSegments` in InteractiveGanttRow,
                      which segments task / summary bars exactly at
                      non-working day boundaries. Holidays keep a
                      slightly stronger red tint because they're
                      meaningful exceptions worth noticing.            ── */}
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
                            ? theme === "light"
                              ? "rgba(248,113,113,0.10)"
                              : "rgba(248,113,113,0.18)"
                            : theme === "light"
                            ? "rgba(15,23,42,0.025)"
                            : "rgba(15,23,42,0.11)",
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
                      pxPerDay={renderPxPerDay}
                      rowIndexMap={rowIndexMap}
                      totalHeight={totalHeight}
                      totalWidth={timelineWidth}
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
                        pxPerDay={renderPxPerDay}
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
            </div>

            {/* ── Last-page footer: special notes (65%) + logo (35%) ── */}
            {page.pageNumber === page.pageCount && (specialNotes || showLogo) ? (() => {
              const noteLines = specialNotes
                ? specialNotes
                    .split("\n")
                    .map((l) => l.replace(/^[•\-\*\d+\.◦▪]\s*/, "").trim())
                    .filter((l) => l.length > 0)
                : [];

              return (
                <div
                  className="schedule-report-footer-block"
                  style={{
                    marginTop: 14,
                    display: "flex",
                    alignItems: "stretch",
                    gap: 0,
                    paddingTop: 14,
                    borderTop: "1px solid var(--border-default)",
                  }}
                >
                  {/* Left 65%: Special Notes in a bordered textbox */}
                  <div style={{ flex: "0 0 65%", paddingRight: 20 }}>
                    {noteLines.length > 0 ? (
                      <>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            marginBottom: 10,
                          }}
                        >
                          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" style={{ color: "var(--text-tertiary)", flexShrink: 0 }}>
                            <rect x="1" y="1" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5"/>
                            <path d="M3 4.5h6M3 6.5h6M3 8.5h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                          </svg>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              textTransform: "uppercase",
                              letterSpacing: "0.08em",
                              color: "var(--text-tertiary)",
                            }}
                          >
                            Special Notes
                          </span>
                        </div>
                        {/* Bordered text box for notes */}
                        <div
                          style={{
                            border: "1px solid var(--border-default)",
                            borderRadius: 6,
                            padding: "12px 14px",
                            background: theme === "light" ? "#F8FAFC" : "rgba(255,255,255,0.03)",
                          }}
                        >
                          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                            {noteLines.map((line, i) => (
                              <li key={i} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                                <span
                                  style={{
                                    color: "var(--brand-teal)",
                                    fontWeight: 700,
                                    fontSize: 15,
                                    lineHeight: "1.4",
                                    flexShrink: 0,
                                  }}
                                >
                                  •
                                </span>
                                <span
                                  style={{
                                    fontSize: 12,
                                    lineHeight: 1.65,
                                    color: "var(--text-secondary)",
                                    textAlign: "justify",
                                  }}
                                >
                                  {line}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </>
                    ) : null}
                  </div>

                  {/* Right 35%: Logo only, centered, padded */}
                  {showLogo ? (
                    <div
                      style={{
                        flex: "0 0 35%",
                        paddingLeft: 20,
                        borderLeft: "1px solid var(--border-default)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: "8px 24px",
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/sc-logo.png`}
                        alt="Company logo"
                        style={{
                          maxHeight: 90,
                          maxWidth: "100%",
                          objectFit: "contain",
                          display: "block",
                        }}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })() : null}

            {/* ── Per-page footer strip (appears on every page) ── */}
            <div
              className="schedule-report-page-footer"
              style={{
                marginTop: 10,
                paddingTop: 7,
                borderTop: "1px solid var(--border-default)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 11,
                color: "var(--text-tertiary)",
              }}
            >
              <span>Page {page.pageNumber} of {page.pageCount} · Confidential</span>
              <span>© {new Date().getFullYear()} Structum Pty Ltd</span>
            </div>
          </section>
        );
      })}

      <style jsx global>{`
        @page {
          size: A3 landscape;
          margin: 2mm;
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
            padding: 2px !important;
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
            break-inside: auto;
            page-break-inside: auto;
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
            width: 100% !important;
            border: 1px solid ${
              theme === "light" ? "#E2E8F0" : "#353539"
            } !important;
            border-radius: 0 !important;
            min-height: 0 !important;
            break-inside: auto !important;
            page-break-inside: auto !important;
          }

          /* ── Gantt header/body stretch to fill available width ── */
          .scheduler-gantt-header,
          .scheduler-gantt-body {
            overflow: visible !important;
          }

          .schedule-report-table-side,
          .schedule-report-gantt-side {
            overflow: hidden !important;
          }
        }
      `}</style>
    </div>
  );
}
