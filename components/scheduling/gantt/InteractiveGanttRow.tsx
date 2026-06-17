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

// Build the per-day segments that fill a bar's container.
//
// CRITICAL FIX (client feedback "1d task splits, makes no sense"):
// segments are now built in WHOLE-DAY UNITS, not in time-fraction units.
//
//   Before: a 1d task (08:00 → 16:00 = 8h) produced a single 12.67-px-wide
//   segment inside a 38-px-wide column, leaving 25 px empty on the right.
//   That looked like the bar was "split" or "shrunk" mid-column.
//
//   Now: each day the bar spans contributes one full column-width
//   segment, working or non-working. Consecutive same-state days merge.
//   The total of all segments equals the bar's container width, so:
//     • 1d task → one full-column working segment (no shrink)
//     • Mon→Fri task → one solid 5-column working segment
//     • Mon→next-Mon task → 5-col working + 2-col non-working + 1-col
//       working — visibly broken at the weekend, matching the older
//       client-approved rendering.
//
// The caller's `visualDays` uses Math.ceil on the same offset, so the
// segment count matches `visualDays` exactly and there's no gap or
// overflow at the end of the bar.
function buildBarSegments(
  startDate: Date,
  finishDate: Date,
  pxPerDay: number,
  calendarData: CalendarData | null,
  task: Task
): Array<{ relX: number; w: number; isWorking: boolean }> {
  const MS_PER_DAY = 86_400_000;

  // Snap both ends to LOCAL midnight — matches the column grid (see
  // `generateMinorTicks` / `generateNonWorkingColumns`) and the caller's
  // `startDay` for `barLeft`.
  const startDay = new Date(startDate);
  startDay.setHours(0, 0, 0, 0);

  // Number of day columns the bar occupies. Must match the caller's
  // visualDays = max(1, ceil(finishOffsetDays)) so segments fill the
  // container exactly.
  const finishOffsetDays =
    (finishDate.getTime() - startDay.getTime()) / MS_PER_DAY;
  const totalDays = Math.max(1, Math.ceil(finishOffsetDays));

  const resolvedCalendar = resolveTaskCalendar(calendarData, task);
  const segments: Array<{ relX: number; w: number; isWorking: boolean }> = [];

  const cursor = new Date(startDay);
  for (let i = 0; i < totalDays; i++) {
    const working = resolvedCalendar
      ? isWorkingDay(cursor, resolvedCalendar)
      : isDayWorking(cursor, null, task);
    const relX = i * pxPerDay;
    const last = segments[segments.length - 1];
    if (last && last.isWorking === working) {
      // Extend the previous same-state run (Mon+Tue+Wed → one segment).
      last.w += pxPerDay;
    } else {
      segments.push({ relX, w: pxPerDay, isWorking: working });
    }
    // Advance one local day. `setDate(getDate() + 1)` correctly handles
    // month rollovers and DST shifts.
    cursor.setDate(cursor.getDate() + 1);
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
  // Milestone visual is driven SOLELY by the explicit `is_milestone`
  // flag (toggled in the Task Details panel). A 0-duration task that
  // is NOT marked as milestone is honored as a 0-duration regular
  // task — do not auto-promote.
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
  // BUG FIX (client report: "Plumbing Wall (Inspection) i set 0d but it
  // still shows 1 day in the chart"): for a true zero-duration task
  // that's NOT marked as a milestone we previously forced visualDays
  // to a minimum of 1, painting a full-day bar. Now we honour the
  // zero duration — the bar collapses to a slim vertical marker
  // (NARROW_MARKER_PX) at the start position. Tasks with any positive
  // duration still get the 1-column floor so a 1d bar reads as a
  // single column.
  const NARROW_MARKER_PX = 6;
  const isZeroDuration = task.duration_minutes === 0 && !task.is_milestone;
  const visualDays = isZeroDuration
    ? 0
    : Math.max(1, Math.ceil(finishOffsetDays));

  let barLeft = dateToX(startDay, dateRange.refStart, pxPerDay);
  let barWidth = isZeroDuration
    ? NARROW_MARKER_PX
    : Math.max(visualDays * pxPerDay, 2);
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

  // For zero-duration non-milestone tasks the bar collapses to a slim
  // marker — there are no per-day segments to draw (and rendering one
  // would visually overflow the narrow marker width). The fallback
  // render path below paints a single solid block instead.
  const barSegments = isZeroDuration
    ? null
    : buildBarSegments(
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
    // line — 3px main beam with downward-pointing triangle end-caps
    // (drawn inline below as CSS triangles).
    const SUMMARY_BAR_HEIGHT = 3;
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

        {/* Main horizontal bar — segmented across non-working days.
            Working chunks render as the full summary beam; non-working
            chunks render a 1px connector line (same colour) so the eye
            reads the summary as one continuous timeline that visibly
            breaks at weekends/holidays. */}
        {(barSegments ?? []).map((seg, idx) => {
          const prev = barSegments[idx - 1];
          const next = barSegments[idx + 1];
          if (seg.isWorking) {
            return (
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
            );
          }
          // Non-working gap → connector line only between two working
          // chunks. Skip at the very start / very end of the bar.
          if (prev && next && prev.isWorking && next.isWorking) {
            return (
              <div
                key={`summary-gap-${idx}`}
                aria-hidden
                className="absolute pointer-events-none"
                style={{
                  left: seg.relX,
                  top: sy + Math.max(0, Math.floor((SUMMARY_BAR_HEIGHT - 1) / 2)),
                  width: Math.max(seg.w, 1),
                  height: 1,
                  background: solidColor,
                  opacity: 0.6,
                }}
              />
            );
          }
          return (
            <span
              key={`summary-gap-${idx}`}
              aria-hidden
              style={{ display: "none" }}
            />
          );
        })}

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

        {/* MS Project–style summary end-caps — small DOWN-pointing
            triangles at each end of the beam, hanging below the bar
            line. Drawn via CSS border-triangle technique:
            left+right borders transparent, top border solid =
            ▼ shape. Positioned so each triangle's top edge sits flush
            with the beam's bottom. */}
        <div
          className="absolute pointer-events-none"
          style={{
            left: 0,
            top: sy + SUMMARY_BAR_HEIGHT,
            width: 0,
            height: 0,
            borderLeft: "4px solid transparent",
            borderRight: "4px solid transparent",
            borderTop: `5px solid ${solidColor}`,
            opacity:
              hovered || isSelected
                ? 1
                : "var(--gantt-summary-opacity, 0.9)",
          }}
        />
        <div
          className="absolute pointer-events-none"
          style={{
            right: 0,
            top: sy + SUMMARY_BAR_HEIGHT,
            width: 0,
            height: 0,
            borderLeft: "4px solid transparent",
            borderRight: "4px solid transparent",
            borderTop: `5px solid ${solidColor}`,
            opacity:
              hovered || isSelected
                ? 1
                : "var(--gantt-summary-opacity, 0.9)",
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

  const labelText = displayTaskName(task);

  // Client request: bar must stay bright at its full brand color
  // regardless of hover state — no hover-variant swap that read as
  // "dimming" on some monitors.
  const fillColor = barColor;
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
      {/* ── Segmented bar (working day gaps) ───────────────────
          Non-working segments are now true transparent gaps, so each
          working segment needs to look like its own self-contained
          chunk — round the corner on its OUTER edges (the edge that
          touches either the bar's boundary or a non-working gap).  */}
      {barSegments ? (
        barSegments.map((seg, idx) => {
          const prev = barSegments[idx - 1];
          const next = barSegments[idx + 1];
          // A working segment's left edge is "outer" if it's the very
          // first segment OR the previous segment is a gap.
          const leftOuter = idx === 0 || (prev && !prev.isWorking);
          // Same for the right edge.
          const rightOuter =
            idx === barSegments.length - 1 || (next && !next.isWorking);

          return seg.isWorking ? (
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
                  leftOuter && rightOuter
                    ? 4
                    : leftOuter
                    ? "4px 0 0 4px"
                    : rightOuter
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
            /* Non-working segment — thin connector line through the
               gap, same colour as the bar. The bar still visibly
               BREAKS at weekends / holidays (working chunks keep
               their rounded ends), but a 2px line ties them together
               so the eye reads the task as one continuous timeline
               instead of two unrelated bars.
               We skip the connector at the very start / very end of
               the bar (no preceding / following working chunk to
               connect). */
            (prev && next && prev.isWorking && next.isWorking) ? (
              <div
                key={idx}
                aria-hidden
                className="absolute pointer-events-none"
                style={{
                  left: seg.relX,
                  // Centre a 2px line vertically inside the bar row.
                  top: Math.max(0, Math.floor((barHeight - 2) / 2)),
                  width: Math.max(seg.w, 1),
                  height: 2,
                  background: fillColor,
                  opacity: 0.65,
                }}
              />
            ) : (
              <span key={idx} aria-hidden style={{ display: "none" }} />
            )
          );
        })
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
