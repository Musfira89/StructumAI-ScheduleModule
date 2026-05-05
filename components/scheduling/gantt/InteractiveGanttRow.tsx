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

import { memo, useCallback, useState } from "react";
import { Check } from "lucide-react";
import type { Task } from "@/types";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";
import { formatDuration, formatGridDate } from "@/lib/grid-helpers";
import {
  isWorkingDay,
  type CalendarData,
} from "@/lib/scheduling/calendar-resolver";

const BAR_TOP_OFFSET = 4;
const BAR_HEIGHT = 22;
const ROW_HEIGHT = 32;
const EDGE_HIT_ZONE = 6;
const CONNECTOR_SIZE = 7;

// ── Types ─────────────────────────────────────────────────────

export type DragMode = "move" | "resize-left" | "resize-right" | null;

export interface DragState {
  taskUid: string;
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
  onSelect: () => void;
  onDragStart: (taskUid: string, mode: DragMode, startX: number) => void;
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
      Boolean(calendarData.allow_weekend_work) || overrideSat || overrideSun,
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
  const totalDays = Math.max(1, Math.ceil((finishMs - startMs) / MS_PER_DAY));

  const segments: Array<{ relX: number; w: number; isWorking: boolean }> = [];
  let segRelStart = 0;
  let segWorking = isDayWorking(startDate, calendarData, task);

  for (let i = 1; i <= totalDays; i++) {
    const dayDate = new Date(startMs + i * MS_PER_DAY);
    const isLast = i === totalDays;
    const isWorking =
      isLast ? segWorking : isDayWorking(dayDate, calendarData, task);

    if (isWorking !== segWorking || isLast) {
      const segEndDate = isLast ? finishDate : dayDate;
      const segRelEnd =
        ((segEndDate.getTime() - startDate.getTime()) / MS_PER_DAY) * pxPerDay;
      segments.push({ relX: segRelStart, w: Math.max(segRelEnd - segRelStart, 1), isWorking: segWorking });
      segRelStart = segRelEnd;
      segWorking = isWorking;
    }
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
    if (isSummary || isMilestone) { onSelect(); return; }
    e.stopPropagation();
    e.preventDefault();
    onSelect();

    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const relX = e.clientX - rect.left;

    let mode: DragMode = "move";
    if (relX <= EDGE_HIT_ZONE) mode = "resize-left";
    else if (relX >= rect.width - EDGE_HIT_ZONE) mode = "resize-right";

    onDragStart(task.task_uid, mode, e.clientX);
  }, [task.task_uid, isSummary, isMilestone, onSelect, onDragStart]);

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

  let barLeft = dateToX(startDate, dateRange.refStart, pxPerDay);
  let barWidth = Math.max(dateToX(finishDate, dateRange.refStart, pxPerDay) - barLeft, 2);

  // Apply drag preview offset
  if (dragState && dragState.taskUid === task.task_uid) {
    if (dragState.mode === "move") {
      barLeft = dragState.origLeft + dragState.deltaX;
    } else if (dragState.mode === "resize-left") {
      const newLeft = dragState.origLeft + dragState.deltaX;
      const newWidth = dragState.origWidth - dragState.deltaX;
      barLeft = newLeft;
      barWidth = Math.max(newWidth, pxPerDay * 0.5);
    } else if (dragState.mode === "resize-right") {
      barWidth = Math.max(dragState.origWidth + dragState.deltaX, pxPerDay * 0.5);
    }
  }

  const pctComplete = Number(task.percent_complete) || 0;
  const progressWidth = Math.round((pctComplete / 100) * barWidth);

  const tooltip = [
    task.name,
    `${formatGridDate(task.start_at)} → ${formatGridDate(task.finish_at)}`,
    `Duration: ${formatDuration(task.duration_minutes, 8)}`,
    pctComplete > 0 ? `Complete: ${Math.round(pctComplete)}%` : null,
    isCritical ? "⚠ Critical Path" : null,
  ].filter(Boolean).join("\n");

  // ══════════════════════════════════════════════════════════
  // MILESTONE — Diamond shape
  // ══════════════════════════════════════════════════════════
  if (isMilestone) {
    const cx = barLeft;
    const cy = BAR_TOP_OFFSET + BAR_HEIGHT / 2;
    const size = 16;
    const isComplete = pctComplete >= 100;
    const color = isCritical
      ? "var(--gantt-critical, #F56565)"
      : "var(--gantt-milestone, #ECC94B)";

    return (
      <div
        className="absolute"
        style={{ left: cx - size / 2, top: cy - size / 2 }}
        onClick={(e) => { e.stopPropagation(); onSelect(); }}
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
        {/* Milestone label — theme-aware text colour. */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap"
          style={{ left: size / 2 + 8 }}
        >
          <span
            className="text-[10px] font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {task.name}
          </span>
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
    const sy = BAR_TOP_OFFSET + BAR_HEIGHT - SUMMARY_BAR_HEIGHT;
    const criticalColor = "#F56565";
    const normalColor = "#2DBDB6";
    const solidColor = isCritical ? criticalColor : normalColor;

    return (
      <div
        className="absolute cursor-pointer"
        style={{ left: barLeft, top: 0, width: barWidth, height: ROW_HEIGHT }}
        onClick={(e) => { e.stopPropagation(); onSelect(); }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        title={tooltip}
      >
        {/* Label ABOVE the bar — always visible */}
        <div
          className="absolute flex items-center"
          style={{ top: 0, left: 0, height: sy, maxWidth: barWidth + 150 }}
        >
          <span
            className="truncate text-[10px] font-semibold"
            style={{
              color: isCritical ? criticalColor : "var(--text-primary)",
            }}
          >
            {task.name}
          </span>
        </div>

        {/* Main horizontal bar — thin, solid colour */}
        <div
          className="absolute left-0 right-0"
          style={{
            top: sy,
            height: SUMMARY_BAR_HEIGHT,
            background: solidColor,
            borderRadius: 1,
            opacity: hovered || isSelected ? 1 : 0.9,
            boxShadow: isSelected
              ? `0 0 0 2px rgba(45,189,182,0.35)`
              : "none",
            transition: "opacity 0.15s ease, box-shadow 0.15s ease",
          }}
        />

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
            opacity: hovered || isSelected ? 1 : 0.85,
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
            opacity: hovered || isSelected ? 1 : 0.85,
          }}
        />
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════
  // NORMAL TASK BAR
  // ══════════════════════════════════════════════════════════
  const isDragging = dragState?.taskUid === task.task_uid;
  const barColor = isCritical
    ? "var(--gantt-critical, #F56565)"
    : "var(--gantt-bar, var(--brand-teal, #2DBDB6))";
  const barHoverColor = isCritical
    ? "var(--gantt-critical-hover, #FC8181)"
    : "var(--gantt-bar-hover, var(--brand-teal-hover, #35D1C9))";

  // Label placement: inside if bar is wide enough, outside-right if too narrow
  const labelText = task.name;
  const estimatedLabelWidth = labelText.length * 6.2 + 16; // rough px estimate
  const showLabelInside = barWidth >= estimatedLabelWidth;

  // Non-working day segmentation: honor the actual resolved calendar,
  // including holidays, exceptions, and per-task Saturday/Sunday overrides.
  const resolvedTaskCalendar = resolveTaskCalendar(calendarData, task);
  const needsSegmentation = !isDragging && Boolean(resolvedTaskCalendar);

  const barSegments = needsSegmentation
    ? buildBarSegments(
        startDate,
        finishDate,
        pxPerDay,
        resolvedTaskCalendar,
        task
      )
    : null;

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
      style={{
        left: barLeft,
        top: BAR_TOP_OFFSET,
        width: barWidth,
        height: BAR_HEIGHT,
        willChange: isDragging ? "transform,left,width" : "auto",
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
                height: BAR_HEIGHT,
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
                top: Math.floor(BAR_HEIGHT / 2),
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

      {/* Label INSIDE bar — white text with a soft shadow keeps it
          legible on the teal bar AND on the darker teal progress
          overlay, in both light and dark themes. */}
      {showLabelInside && (
        <div className="pointer-events-none absolute inset-0 flex items-center px-2">
          <span
            className="truncate text-[10.5px] font-semibold"
            style={{
              color: "#FFFFFF",
              textShadow: "0 1px 2px rgba(0,0,0,0.45)",
            }}
          >
            {labelText}
          </span>
        </div>
      )}

      {/* Label OUTSIDE bar (to the right) when bar is too narrow.
          Theme-aware text colour so it's readable in light mode. */}
      {!showLabelInside && (
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap"
          style={{ left: barWidth + 6 }}
        >
          <span
            className="text-[10px] font-medium"
            style={{ color: "var(--text-secondary)" }}
          >
            {labelText}
          </span>
        </div>
      )}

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
            y={(BAR_HEIGHT - CONNECTOR_SIZE) / 2}
            onMouseDown={(e) => handleConnectorMouseDown("start", e)}
            onMouseUp={() => handleConnectorDrop("start")}
            isConnectorDragging={isConnectorDragging}
          />
          <ConnectorHandle
            edge="finish"
            x={barWidth - CONNECTOR_SIZE / 2 + 1}
            y={(BAR_HEIGHT - CONNECTOR_SIZE) / 2}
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
