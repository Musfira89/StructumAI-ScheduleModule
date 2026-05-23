"use client";

// ═══════════════════════════════════════════════════════════════
// INTERACTIVE GANTT ROW — Drag-to-move, resize, connector handles
//
// FIXES from original:
//   - Summary bars: thicker (8px), visible labels ABOVE bar, proper bracket ticks
//   - Milestone: larger diamond (16px), gold color, checkmark on complete
//   - Normal bars: proper height, label inside or outside based on width
//   - Progress fill: visible darker overlay
//   - Deadline/constraint markers: correctly positioned
//   - Connector handles: properly sized and positioned
// ═══════════════════════════════════════════════════════════════

import { memo, useCallback, useState, type ReactNode } from "react";
import { Check, Search } from "lucide-react";
import type { Task } from "@/types";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";
import { displayTaskName, formatDuration, formatGridDate } from "@/lib/grid-helpers";
import {
  isWorkingDay,
  type CalendarData,
} from "@/lib/scheduling/calendar-resolver";

const BAR_TOP_OFFSET = 4;
const BAR_HEIGHT = 22;
const ROW_HEIGHT = 32;
const EDGE_HIT_ZONE = 6;
const CONNECTOR_SIZE = 7;

function InspectionIcon({ inside = false }: { inside?: boolean }) {
  return (
    <Search
      className="h-3 w-3 shrink-0"
      strokeWidth={2.5}
      style={{
        color: inside
          ? "var(--gantt-bar-label-color, #FFFFFF)"
          : "var(--gantt-inspection, #F59E0B)",
      }}
      aria-hidden="true"
    />
  );
}

function LabelPill({
  children,
  background,
  borderColor,
  textColor,
}: {
  children: ReactNode;
  background: string;
  borderColor?: string;
  textColor?: string;
}) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold"
      style={{
        color: textColor ?? "var(--gantt-bar-label-color, #FFFFFF)",
        background,
        border: borderColor ? `1px solid ${borderColor}` : "1px solid transparent",
        boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
        textShadow: textColor ? "none" : "0 1px 2px rgba(0,0,0,0.35)",
      }}
    >
      {children}
    </span>
  );
}

// ── Types ─────────────────────────────────────────────────────

export type DragMode = "move" | "resize-left" | "resize-right" | null;

export interface DragState {
  taskUid: string;
  taskUids?: string[];
  mode: DragMode;
  deltaX: number;
  origLeft: number;
  origWidth: number;
}

export interface ConnectorDragState {
  sourceTaskUid: string;
  sourceEdge: "start" | "finish";
  mouseX: number;
  mouseY: number;
}

interface InteractiveGanttRowProps {
  task: Task;
  dateRange: GanttDateRange;
  pxPerDay: number;
  isSelected: boolean;
  isCritical: boolean;
  hasChildren: boolean;
  dragState: DragState | null;
  isConnectorDragging: boolean;
  calendarData?: CalendarData | null;
  rowHeight?: number;
  barHeight?: number;
  barTopOffset?: number;
  onSelect: (event?: React.MouseEvent) => void;
  onDragStart: (
    taskUid: string,
    mode: DragMode,
    startX: number,
    includeWithSelection?: boolean
  ) => void;
  onConnectorDragStart: (taskUid: string, edge: "start" | "finish", clientX: number, clientY: number) => void;
  onConnectorDrop: (targetTaskUid: string, targetEdge: "start" | "finish") => void;
}

// ── Non-working day segment helper ───────────────────────────────
// Returns true if the given date's day-of-week is a working day given
// the calendar's sat/sun flags AND any per-task overrides.
function isDayWorking(
  date: Date,
  calendarData: CalendarData | null,
  task: Task
): boolean {
  const resolvedCalendar = resolveTaskCalendar(calendarData, task);
  if (resolvedCalendar) {
    return isWorkingDay(date, resolvedCalendar);
  }
  const dow = date.getDay();
  if (dow === 6) { // Saturday
    return Boolean(task.sat_work_override) || Boolean(task.weekend_work_override);
  }
  if (dow === 0) { // Sunday
    return Boolean(task.sun_work_override) || Boolean(task.weekend_work_override);
  }
  return true; // Mon–Fri
}

function resolveTaskCalendar(
  calendarData: CalendarData | null,
  task: Task
): CalendarData | null {
  if (!calendarData) return null;

  const overrideSat =
    Boolean(task.sat_work_override) || Boolean(task.weekend_work_override);
  const overrideSun =
    Boolean(task.sun_work_override) || Boolean(task.weekend_work_override);

  if (!overrideSat && !overrideSun) return calendarData;

  const monWindows = calendarData.workweek.mon ?? [];
  return {
    ...calendarData,
    allow_weekend_work:
      Boolean(calendarData.allow_weekend_work) ||
      Boolean(task.weekend_work_override),
    workweek: {
      ...calendarData.workweek,
      sat:
        overrideSat && (calendarData.workweek.sat?.length ?? 0) === 0
          ? monWindows
          : calendarData.workweek.sat,
      sun:
        overrideSun && (calendarData.workweek.sun?.length ?? 0) === 0
          ? monWindows
          : calendarData.workweek.sun,
    },
  };
}

// Builds a list of contiguous segments across the bar's date range.
// Each segment has a pixel offset from barLeft, a pixel width, and
// whether it represents working or non-working time.
function buildBarSegments(
  startDate: Date,
  finishDate: Date,
  pxPerDay: number,
  calendarData: CalendarData | null,
  task: Task
): Array<{ relX: number; w: number; isWorking: boolean }> {
  const MS_PER_DAY = 86_400_000;
  const startMs = startDate.getTime();
  const finishMs = finishDate.getTime();
  if (finishMs <= startMs) {
    return [{ relX: 0, w: 1, isWorking: true }];
  }

  const resolvedCalendar = resolveTaskCalendar(calendarData, task);
  const segments: Array<{ relX: number; w: number; isWorking: boolean }> = [];
  // Snap the cursor to LOCAL midnight of the start day so day boundaries
  // line up with the on-screen column grid (which is also drawn at local
  // midnight by `generateNonWorkingColumns`). The segment positions are
  // measured FROM the bar's startMs, but each per-day boundary is at a
  // local midnight, ensuring the visual break sits on the column edge.
  const cursor = new Date(startDate);
  cursor.setHours(0, 0, 0, 0);
  const endDay = new Date(finishDate);
  endDay.setHours(0, 0, 0, 0);

  while (cursor <= endDay) {
    const dayStart = cursor.getTime();
    // dayEnd uses the next LOCAL midnight (not dayStart + 24h) so it
    // survives DST transitions correctly. Without this, on a spring-
    // forward day the segment would be 1h too long and the next day's
    // segment would visually shift left by 1h.
    const nextCursor = new Date(cursor);
    nextCursor.setDate(nextCursor.getDate() + 1);
    const dayEnd = nextCursor.getTime();
    const effectiveStart = Math.max(startMs, dayStart);
    const effectiveEnd = Math.min(finishMs, dayEnd);

    if (effectiveEnd > effectiveStart) {
      const working = resolvedCalendar
        ? isWorkingDay(cursor, resolvedCalendar)
        : isDayWorking(cursor, null, task);
      // Round to whole pixels so the segment edges land exactly on the
      // column-grid pixel boundaries. Sub-pixel positions caused the
      // user-reported "bars look like they break between Th 7 and Fr 8
      // instead of at Sa 9 / Su 10" — the segment edge was rendering
      // at e.g. 12.4px while the Sat column edge was at 12px, leaving
      // a one-pixel sliver mid-bar that read like a wrong break.
      const relX = Math.round(
        ((effectiveStart - startMs) / MS_PER_DAY) * pxPerDay
      );
      const segEnd = Math.round(
        ((effectiveEnd - startMs) / MS_PER_DAY) * pxPerDay
      );
      const w = Math.max(segEnd - relX, 1);
      const last = segments[segments.length - 1];

      if (last && last.isWorking === working) {
        // Extend the previous same-state segment so contiguous working
        // (or non-working) days render as ONE continuous block. Always
        // recompute width from the absolute end position so floating
        // partial-day pieces can't leave a stray gap.
        last.w = Math.max(segEnd - last.relX, last.w);
      } else {
        segments.push({
          relX,
          w,
          isWorking: working,
        });
      }
    }

    cursor.setTime(nextCursor.getTime());
  }

  return segments;
}

function InteractiveGanttRowInner({
  task,
  dateRange,
  pxPerDay,
  isSelected,
  isCritical,
  hasChildren,
  dragState,
  isConnectorDragging,
  calendarData = null,
  rowHeight = ROW_HEIGHT,
  barHeight = BAR_HEIGHT,
  barTopOffset = BAR_TOP_OFFSET,
  onSelect,
  onDragStart,
  onConnectorDragStart,
  onConnectorDrop,
}: InteractiveGanttRowProps) {
  const [hovered, setHovered] = useState(false);
  const isSummary = task.is_summary || hasChildren;
  const isMilestone = task.is_milestone;

  // ── Hooks before early return ──────────────────────────────

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Right- and middle-click are reserved for the gantt-pan handler.
    // Letting them through means the user can right-click-drag from
    // anywhere — including on top of a bar — to scroll the timeline,
    // matching the client request to "right click drag to quickly
    // navigate left to right."
    if (e.button === 2 || e.button === 1) return;
    if (isSummary || isMilestone) { onSelect(e); return; }
    e.stopPropagation();
    e.preventDefault();

    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const relX = e.clientX - rect.left;

    let mode: DragMode = "move";
    if (relX <= EDGE_HIT_ZONE) mode = "resize-left";
    else if (relX >= rect.width - EDGE_HIT_ZONE) mode = "resize-right";

    if ((e.ctrlKey || e.metaKey) && !isSelected) {
      onSelect(e);
      return;
    }

    if (!isSelected) {
      onSelect(e);
    }

    onDragStart(
      task.task_uid,
      e.ctrlKey || e.metaKey ? "move" : mode,
      e.clientX,
      e.ctrlKey || e.metaKey
    );
  }, [task.task_uid, isSummary, isMilestone, isSelected, onSelect, onDragStart]);

  const handleConnectorMouseDown = useCallback((edge: "start" | "finish", e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onConnectorDragStart(task.task_uid, edge, e.clientX, e.clientY);
  }, [task.task_uid, onConnectorDragStart]);

  const handleConnectorDrop = useCallback((edge: "start" | "finish") => {
    onConnectorDrop(task.task_uid, edge);
  }, [task.task_uid, onConnectorDrop]);

  // ── Early return if no dates ──────────────────────────────
  if (!task.start_at && !task.finish_at) return null;

  const startDate = task.start_at ? new Date(task.start_at) : new Date(task.finish_at!);
  const finishDate = task.finish_at ? new Date(task.finish_at) : startDate;

  // Snap the visible bar to whole calendar-day columns.
  //
  // BUG FIX: The Gantt body's column grid is laid out at LOCAL midnight
  // (see `generateMinorTicks` / `generateNonWorkingColumns`, which both
  // advance via `setHours(0,0,0,0)` and `setDate(... + 1)`). The bar
  // therefore MUST also snap to local midnight; using `Date.UTC(...)`
  // here shifted the bar by the local timezone offset (e.g. +5:30 in IST
  // → ~8.7px right at 38 px/day), so a 1-day bar ended one column too
  // far right and visually "bled" into the next day. Snapping to local
  // midnight aligns the bar's left edge exactly with the day column.
  //
  // Width: prefer `Math.round` over `Math.ceil` so that small floating-
  // point overshoot (e.g. 1.0001 days) doesn't promote a 1-day bar into
  // a 2-day-wide bar. With a 1-day minimum we still guarantee single-
  // day tasks render one whole column wide.
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const startDay = new Date(startDate);
  startDay.setHours(0, 0, 0, 0); // LOCAL midnight — matches column grid
  // Number of LOCAL day columns the bar should span:
  //   offsetDays = (finishMoment - localMidnightOfStart) / 1 day
  //   width      = ceil(offsetDays), minimum 1
  // `ceil` correctly handles all the conventions our engine produces:
  //   • finish = same-day 16:00 (8h after 08:00) → 0.67 → 1 column
  //   • finish = next-day 16:00 (2d task)         → 1.67 → 2 columns
  //   • finish = exactly next-day midnight        → 1.00 → 1 column
  //   • finish = Friday 16:00 from Monday (5d)    → 4.67 → 5 columns
  // We deliberately stopped using `Math.round` on a 24-hour fraction
  // because it under-counted multi-day tasks (a 2d task is only ~32h
  // real elapsed time, which rounds DOWN to 1 day).
  const finishOffsetDays =
    (finishDate.getTime() - startDay.getTime()) / MS_PER_DAY;
  const visualDays = Math.max(1, Math.ceil(finishOffsetDays));

  let barLeft = dateToX(startDay, dateRange.refStart, pxPerDay);
  let barWidth = Math.max(visualDays * pxPerDay, 2);
  // For move-mode drag we keep barLeft at its original value and apply
  // the offset via CSS transform instead. transform is GPU-composited —
  // it skips layout, so the bar tracks the cursor with zero lag.
  let dragTranslateX = 0;

  const isDragMember =
    dragState?.taskUid === task.task_uid ||
    Boolean(dragState?.taskUids?.includes(task.task_uid));

  if (dragState && isDragMember) {
    if (dragState.mode === "move") {
      dragTranslateX = dragState.deltaX;        // applied as transform below
    } else if (dragState.taskUid === task.task_uid && dragState.mode === "resize-left") {
      barLeft  = dragState.origLeft + dragState.deltaX;
      barWidth = Math.max(dragState.origWidth - dragState.deltaX, pxPerDay * 0.5);
    } else if (dragState.taskUid === task.task_uid && dragState.mode === "resize-right") {
      barWidth = Math.max(dragState.origWidth + dragState.deltaX, pxPerDay * 0.5);
    }
  }

  const pctComplete = Number(task.percent_complete) || 0;
  const progressWidth = Math.round((pctComplete / 100) * barWidth);
  const isInspection = task.is_permit_inspection;

  const tooltip = [
    displayTaskName(task),
    `${formatGridDate(task.start_at)} → ${formatGridDate(task.finish_at)}`,
    `Duration: ${formatDuration(task.duration_minutes, 8)}`,
    pctComplete > 0 ? `Complete: ${Math.round(pctComplete)}%` : null,
    isInspection ? "Inspection Task" : null,
    isCritical ? "⚠ Critical Path" : null,
  ].filter(Boolean).join("\n");

  const barSegments = buildBarSegments(
    startDate,
    finishDate,
    pxPerDay,
    calendarData,
    task
  );

  // ══════════════════════════════════════════════════════════
  // MILESTONE — Diamond shape
  // ══════════════════════════════════════════════════════════
  if (isMilestone) {
    const cx = barLeft;
    const cy = barTopOffset + barHeight / 2;
    const size = 16;
    const isComplete = pctComplete >= 100;
    // Milestones keep their semantic gold color even on the critical path.
    const color = "var(--gantt-milestone-light, #FDE68A)";

    return (
      <div
        className="absolute"
        data-gantt-bar="true"
        style={{ left: cx - size / 2, top: cy - size / 2 }}
        onClick={(e) => { e.stopPropagation(); onSelect(e); }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        title={tooltip}
      >
        {/* Diamond */}
        <div
          style={{
            width: size,
            height: size,
            transform: `rotate(45deg)${isSelected ? " scale(1.2)" : hovered ? " scale(1.1)" : ""}`,
            background: color,
            borderRadius: 2,
            boxShadow: isSelected
              ? `0 0 0 3px rgba(45,189,182,0.35), 0 4px 10px rgba(0,0,0,0.3)`
              : `0 2px 8px rgba(0,0,0,0.3)`,
            transition: "transform 0.15s ease, box-shadow 0.15s ease",
            cursor: "pointer",
          }}
        />
        {/* Checkmark for completed milestones */}
        {isComplete && (
          <div
            className="pointer-events-none absolute flex items-center justify-center"
            style={{ left: 0, top: 0, width: size, height: size }}
          >
            <Check className="h-3 w-3 text-white drop-shadow" strokeWidth={3} />
          </div>
        )}
        {/* Milestone label — background matches the diamond colour. */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap"
          style={{ left: size / 2 + 8 }}
        >
          <LabelPill
            background={color}
            textColor="rgba(120,53,15,0.95)"
          >
            {isInspection && <InspectionIcon />}
            <span className="truncate">{displayTaskName(task)}</span>
          </LabelPill>
        </div>
        {/* Connector handles */}
        {(hovered || isConnectorDragging) && (
          <>
            <ConnectorHandle
              edge="start"
              x={-CONNECTOR_SIZE - 2}
              y={(size - CONNECTOR_SIZE) / 2}
              onMouseDown={(e) => handleConnectorMouseDown("start", e)}
              onMouseUp={() => handleConnectorDrop("start")}
              isConnectorDragging={isConnectorDragging}
            />
            <ConnectorHandle
              edge="finish"
              x={size + 2}
              y={(size - CONNECTOR_SIZE) / 2}
              onMouseDown={(e) => handleConnectorMouseDown("finish", e)}
              onMouseUp={() => handleConnectorDrop("finish")}
              isConnectorDragging={isConnectorDragging}
            />
          </>
        )}
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════
  // SUMMARY — Bracket bar with label ABOVE
  // ══════════════════════════════════════════════════════════
  if (isSummary) {
    // Thinner MS-Project–style summary bar. Client requested a leaner
    // line — 3px main bar with proportionally smaller end-caps.
    const SUMMARY_BAR_HEIGHT = 3;
    const TICK_WIDTH = 2;
    const TICK_HEIGHT = 7;
    const sy = barTopOffset + barHeight - SUMMARY_BAR_HEIGHT;
    const normalColor = "#2DBDB6";
    const solidColor = normalColor;

    return (
      <div
        className="absolute cursor-pointer"
        data-gantt-bar="true"
        style={{ left: barLeft, top: 0, width: barWidth, height: rowHeight }}
        onClick={(e) => { e.stopPropagation(); onSelect(e); }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        title={tooltip}
      >
        {/* Label ABOVE the bar — always visible */}
        <div
          className="absolute flex items-center"
          style={{ top: 0, left: 0, height: sy, maxWidth: barWidth + 150 }}
        >
          <LabelPill
            background="var(--gantt-summary-label-bg, rgba(15,23,42,0.72))"
            borderColor="var(--gantt-summary-label-border, rgba(45,189,182,0.24))"
            textColor="var(--gantt-summary-label-text, var(--text-secondary))"
          >
            {isInspection && <InspectionIcon />}
            <span className="truncate">{displayTaskName(task)}</span>
          </LabelPill>
        </div>

        {/* Main horizontal bar — segmented across non-working days */}
        {barSegments.map((seg, idx) =>
          seg.isWorking ? (
            <div
              key={`summary-working-${idx}`}
              className="absolute"
              style={{
                left: seg.relX,
                top: sy,
                width: Math.max(seg.w, 1.5),
                height: SUMMARY_BAR_HEIGHT,
                background: solidColor,
                borderRadius: 1,
                opacity:
                  hovered || isSelected
                    ? 0.95
                    : "var(--gantt-summary-opacity, 0.9)",
                boxShadow:
                  isSelected && idx === 0
                    ? `0 0 0 2px rgba(45,189,182,0.35)`
                    : "none",
                transition: "opacity 0.15s ease, box-shadow 0.15s ease",
              }}
            />
          ) : (
            <div
              key={`summary-gap-${idx}`}
              className="absolute pointer-events-none"
              style={{
                left: seg.relX,
                top: sy + 1,
                width: Math.max(seg.w, 1),
                height: 1.5,
                background: solidColor,
                opacity: 0.5,
                borderRadius: 1,
              }}
            />
          )
        )}

        {/* Progress fill inside summary bar */}
        {progressWidth > 0 && (
          <div
            className="absolute"
            style={{
              top: sy,
              left: 0,
              width: Math.min(progressWidth, barWidth),
              height: SUMMARY_BAR_HEIGHT,
              background: "var(--gantt-progress-fill, rgba(0,0,0,0.3))",
              opacity: 0.9,
              borderRadius: "2px 0 0 2px",
            }}
          />
        )}

        {/* Left bracket tick (downward) */}
        <div
          className="absolute"
          style={{
            left: 0,
            top: sy,
            width: TICK_WIDTH,
            height: TICK_HEIGHT,
            background: solidColor,
            borderRadius: "2px 2px 0 0",
            opacity:
              hovered || isSelected
                ? 0.95
                : "var(--gantt-summary-opacity, 0.85)",
          }}
        />

        {/* Right bracket tick (downward) */}
        <div
          className="absolute"
          style={{
            right: 0,
            top: sy,
            width: TICK_WIDTH,
            height: TICK_HEIGHT,
            background: solidColor,
            borderRadius: "2px 2px 0 0",
            opacity:
              hovered || isSelected
                ? 0.95
                : "var(--gantt-summary-opacity, 0.85)",
          }}
        />
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════
  // NORMAL TASK BAR
  // ══════════════════════════════════════════════════════════
  const isDragging = isDragMember;
  // Inspection/permit tasks keep their inspection color even on the
  // critical path so users can still distinguish them at a glance.
  // (Critical-path tasks are signaled via the red CONNECTOR ARROWS,
  // not by re-coloring the bars — bars stay teal as a deliberate
  // client preference.)
  const barColor = isInspection
    ? "var(--gantt-inspection, #F59E0B)"
    : "var(--gantt-bar, var(--brand-teal, #2DBDB6))";
  const barHoverColor = isInspection
    ? "var(--gantt-inspection-hover, #FBBF24)"
    : "var(--gantt-bar-hover, var(--brand-teal-hover, #35D1C9))";

  const labelText = displayTaskName(task);

  // Determine the fill color (resolved once, used across segments)
  const fillColor = hovered && !isDragging ? barHoverColor : barColor;
  const barBoxShadow = isDragging
    ? "0 4px 16px rgba(0,0,0,0.3)"
    : isSelected
    ? "0 0 0 2px rgba(45,189,182,0.4), 0 4px 12px rgba(0,0,0,0.2)"
    : "0 1px 4px rgba(0,0,0,0.15)";

  return (
    <div
      className={`absolute select-none ${isDragging ? "z-30" : isSelected ? "z-10" : ""}`}
      data-gantt-bar="true"
      style={{
        left: barLeft,
        top: barTopOffset,
        width: barWidth,
        height: barHeight,
        // Move drag: GPU-composited transform → zero layout cost, silky smooth
        transform: dragTranslateX !== 0 ? `translateX(${dragTranslateX}px)` : undefined,
        willChange: isDragging ? "transform" : "auto",
      }}
      onMouseDown={handleMouseDown}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={tooltip}
    >
      {/* ── Segmented bar (working day gaps) ─────────────────── */}
      {barSegments ? (
        barSegments.map((seg, idx) =>
          seg.isWorking ? (
            /* Working segment — solid filled bar */
            <div
              key={idx}
              className="absolute"
              style={{
                left: seg.relX,
                top: 0,
                width: Math.max(seg.w, 2),
                height: barHeight,
                background: fillColor,
                borderRadius:
                  idx === 0 && barSegments[barSegments.length - 1] === seg
                    ? 4 // only segment
                    : idx === 0
                    ? "4px 0 0 4px"
                    : idx === barSegments.length - 1
                    ? "0 4px 4px 0"
                    : 0,
                boxShadow: idx === 0 ? barBoxShadow : "none",
                opacity: isDragging ? 0.92 : 1,
                cursor: isDragging ? "grabbing" : "grab",
                transition: "background 0.15s ease",
                // Progress fill: clip progress to this segment
                ...(progressWidth > seg.relX && {
                  overflow: "hidden",
                }),
              }}
            >
              {/* Progress fill within this segment */}
              {progressWidth > seg.relX && (
                <div
                  className="absolute left-0 top-0 h-full"
                  style={{
                    width: Math.min(progressWidth - seg.relX, seg.w),
                    background: "var(--gantt-progress-fill, rgba(0,0,0,0.22))",
                    borderRadius: "inherit",
                  }}
                />
              )}
            </div>
          ) : (
            /* Non-working gap — render the bar as a thin line connecting
               the working segments either side. Per client request the
               bar should "skip" non-working days with just a connecting
               line; we do this with a 1px line at the bar's vertical
               midline plus a subtle dot at each end so the connection
               reads cleanly even when the gap is one day wide. */
            <div
              key={idx}
              className="absolute pointer-events-none"
              style={{
                left: seg.relX,
                top: Math.floor(barHeight / 2),
                width: Math.max(seg.w, 1),
                height: 1.5,
                background: fillColor,
                opacity: 0.55,
                borderRadius: 1,
              }}
            />
          )
        )
      ) : (
        /* ── Single continuous bar (no gaps needed) ──────────── */
        <div
          className="relative h-full w-full overflow-hidden"
          style={{
            background: fillColor,
            borderRadius: 4,
            boxShadow: barBoxShadow,
            cursor: isDragging ? "grabbing" : "grab",
            transition: isDragging ? "none" : "background 0.15s ease, box-shadow 0.15s ease",
            opacity: isDragging ? 0.92 : 1,
          }}
        >
          {/* Progress fill — darker overlay from left */}
          {progressWidth > 0 && (
            <div
              className="absolute left-0 top-0 h-full"
              style={{
                width: progressWidth,
                background: "var(--gantt-progress-fill, rgba(0,0,0,0.22))",
                borderRadius: "4px 0 0 4px",
              }}
            />
          )}
        </div>
      )}

      {/* Label OUTSIDE bar — plain text to the right, no background pill.
          MS-Project style: clean, professional, no visual clutter on the bar. */}
      <div
        className="absolute flex items-center"
        data-gantt-bar="true"
        onMouseDown={handleMouseDown}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(e);
        }}
        style={{
          left: barWidth + 5,
          top: 0,
          height: barHeight,
          maxWidth: 260,
          overflow: "visible",
          whiteSpace: "nowrap",
          cursor: isDragging ? "grabbing" : "grab",
          pointerEvents: "auto",
        }}
      >
        <LabelPill
          background="var(--gantt-outside-label-bg, rgba(255,255,255,0.94))"
          borderColor="var(--gantt-outside-label-border, rgba(15,23,42,0.12))"
          textColor="var(--text-primary)"
        >
          {isInspection && <InspectionIcon />}
          <span className="truncate">{labelText}</span>
        </LabelPill>
      </div>

      {/* Resize handle indicators (visible on hover) */}
      {hovered && !isDragging && (
        <>
          <div
            className="absolute left-0 top-0 h-full transition-opacity hover:opacity-100"
            style={{
              width: 5,
              cursor: "ew-resize",
              borderRadius: "4px 0 0 4px",
              background: "rgba(255,255,255,0.15)",
              opacity: 0,
            }}
          />
          <div
            className="absolute right-0 top-0 h-full transition-opacity hover:opacity-100"
            style={{
              width: 5,
              cursor: "ew-resize",
              borderRadius: "0 4px 4px 0",
              background: "rgba(255,255,255,0.15)",
              opacity: 0,
            }}
          />
        </>
      )}

      {/* Deadline marker — triangle pointing down */}
      {task.deadline && (() => {
        const dx = dateToX(new Date(task.deadline), dateRange.refStart, pxPerDay) - barLeft;
        const isViolated = finishDate > new Date(task.deadline);
        if (dx < -10 || dx > barWidth + 200) return null; // off-screen
        return (
          <div
            className="pointer-events-none absolute"
            style={{
              left: dx - 4,
              top: -5,
              width: 0,
              height: 0,
              borderLeft: "5px solid transparent",
              borderRight: "5px solid transparent",
              borderTop: `8px solid ${isViolated ? "var(--color-error, #F56565)" : "var(--color-warning, #ECC94B)"}`,
              zIndex: 5,
              filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.3))",
            }}
            title={`Deadline: ${new Date(task.deadline).toLocaleDateString()}${isViolated ? " — VIOLATED" : ""}`}
          />
        );
      })()}

      {/* Constraint marker — small rotated diamond */}
      {task.constraint_type !== "ASAP" && task.constraint_date && (() => {
        const isFinishConstraint = task.constraint_type === "FNET" || task.constraint_type === "MFO";
        const label = `${task.constraint_type}: ${new Date(task.constraint_date).toLocaleDateString()}`;
        return (
          <div
            className="pointer-events-none absolute"
            style={{
              left: isFinishConstraint ? barWidth - 4 : -4,
              top: -4,
              width: 8,
              height: 8,
              borderRadius: 2,
              transform: "rotate(45deg)",
              background: "var(--color-constraint, #a78bfa)",
              border: "1.5px solid rgba(255,255,255,0.6)",
              boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
              zIndex: 5,
            }}
            title={label}
          />
        );
      })()}

      {/* Connector handles (shown on hover or during connector drag) */}
      {(hovered || isConnectorDragging) && !isDragging && (
        <>
          <ConnectorHandle
            edge="start"
            x={-CONNECTOR_SIZE / 2 - 1}
            y={(barHeight - CONNECTOR_SIZE) / 2}
            onMouseDown={(e) => handleConnectorMouseDown("start", e)}
            onMouseUp={() => handleConnectorDrop("start")}
            isConnectorDragging={isConnectorDragging}
          />
          <ConnectorHandle
            edge="finish"
            x={barWidth - CONNECTOR_SIZE / 2 + 1}
            y={(barHeight - CONNECTOR_SIZE) / 2}
            onMouseDown={(e) => handleConnectorMouseDown("finish", e)}
            onMouseUp={() => handleConnectorDrop("finish")}
            isConnectorDragging={isConnectorDragging}
          />
        </>
      )}
    </div>
  );
}

// ── Connector handle component ────────────────────────────────

function ConnectorHandle({
  edge,
  x,
  y,
  onMouseDown,
  onMouseUp,
  isConnectorDragging,
}: {
  edge: "start" | "finish";
  x: number;
  y: number;
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseUp: () => void;
  isConnectorDragging: boolean;
}) {
  return (
    <div
      className="absolute rounded-full transition-transform"
      style={{
        left: x,
        top: y,
        width: CONNECTOR_SIZE,
        height: CONNECTOR_SIZE,
        cursor: "crosshair",
        zIndex: 40,
        background: "var(--brand-teal, #2DBDB6)",
        border: "2px solid rgba(255,255,255,0.8)",
        boxShadow: "0 1px 4px rgba(0,0,0,0.3)",
        transform: isConnectorDragging ? "scale(1.3)" : undefined,
      }}
      onMouseDown={onMouseDown}
      onMouseUp={onMouseUp}
    />
  );
}

export const InteractiveGanttRow = memo(InteractiveGanttRowInner, (prev, next) => {
  return (
    prev.task === next.task &&
    prev.isSelected === next.isSelected &&
    prev.isCritical === next.isCritical &&
    prev.pxPerDay === next.pxPerDay &&
    prev.dateRange === next.dateRange &&
    prev.dragState === next.dragState &&
    prev.isConnectorDragging === next.isConnectorDragging &&
    prev.hasChildren === next.hasChildren &&
    prev.calendarData === next.calendarData
  );
});
