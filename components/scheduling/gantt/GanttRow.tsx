"use client";

// ═══════════════════════════════════════════════════════════════
// GANTT ROW — Single task bar / milestone / summary rendering
//
// Renders at the correct Y position using the virtualizer offset.
// Click-to-select syncs with the grid.
// ═══════════════════════════════════════════════════════════════

import { memo } from "react";
import type { Task } from "@/types";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";

const BAR_TOP_OFFSET = 5;
const BAR_HEIGHT = 22;
const SUMMARY_HEIGHT = 8;
const MILESTONE_SIZE = 14;

interface GanttRowProps {
  task: Task;
  dateRange: GanttDateRange;
  pxPerDay: number;
  isSelected: boolean;
  isCritical: boolean;
  hasChildren: boolean;
  onSelect: () => void;
}

function GanttRowInner({
  task,
  dateRange,
  pxPerDay,
  isSelected,
  isCritical,
  hasChildren,
  onSelect,
}: GanttRowProps) {
  const isSummary = task.is_summary || hasChildren;
  const isMilestone = task.is_milestone;

  if (!task.start_at && !task.finish_at) return null;

  const startDate = task.start_at ? new Date(task.start_at) : new Date(task.finish_at!);
  const finishDate = task.finish_at ? new Date(task.finish_at) : startDate;

  const barLeft = dateToX(startDate, dateRange.refStart, pxPerDay);
  const barRight = dateToX(finishDate, dateRange.refStart, pxPerDay);
  const barWidth = Math.max(barRight - barLeft, 2);

  const pctComplete = Number(task.percent_complete) || 0;
  const progressWidth = Math.round((pctComplete / 100) * barWidth);

  // ── Milestone diamond ──────────────────────────────────────
  if (isMilestone) {
    const cx = barLeft;
    const cy = BAR_TOP_OFFSET + BAR_HEIGHT / 2;
    return (
      <div
        className="absolute"
        style={{ left: cx - MILESTONE_SIZE / 2, top: cy - MILESTONE_SIZE / 2 }}
        onClick={(e) => { e.stopPropagation(); onSelect(); }}
      >
        <div
          className={`cursor-pointer transition-all duration-150 ${
            isSelected ? "scale-125" : "hover:scale-110"
          }`}
          style={{
            width: MILESTONE_SIZE,
            height: MILESTONE_SIZE,
            transform: `rotate(45deg) ${isSelected ? "scale(1.25)" : ""}`,
            background: isCritical
              ? "var(--color-critical, #e53e3e)"
              : "var(--color-milestone, #0d4d4d)",
            borderRadius: 2,
            boxShadow: isSelected
              ? "0 0 0 3px rgba(45,189,182,0.4)"
              : "0 1px 3px rgba(0,0,0,0.15)",
          }}
        />
        {/* Constraint / deadline indicators */}
        {task.deadline && (
          <div
            className="absolute"
            style={{
              left: MILESTONE_SIZE + 4,
              top: -2,
              width: 0, height: 0,
              borderLeft: "5px solid transparent",
              borderRight: "5px solid transparent",
              borderTop: "8px solid var(--color-deadline, #d69e2e)",
            }}
            title={`Deadline: ${new Date(task.deadline).toLocaleDateString()}`}
          />
        )}
      </div>
    );
  }

  // ── Summary bracket ────────────────────────────────────────
  if (isSummary) {
    const sy = BAR_TOP_OFFSET + (BAR_HEIGHT - SUMMARY_HEIGHT) / 2 + 2;
    return (
      <div
        className="absolute cursor-pointer"
        style={{ left: barLeft, top: sy, width: barWidth, height: SUMMARY_HEIGHT }}
        onClick={(e) => { e.stopPropagation(); onSelect(); }}
      >
        {/* Main summary bar */}
        <div
          className="relative h-full w-full"
          style={{
            background: isCritical
              ? "var(--color-critical, #e53e3e)"
              : "var(--color-summary-bar, #0d4d4d)",
            borderRadius: 1,
            boxShadow: isSelected
              ? "0 0 0 2px rgba(45,189,182,0.5)"
              : "none",
          }}
        >
          {/* Progress fill */}
          {progressWidth > 0 && (
            <div
              className="absolute left-0 top-0 h-full"
              style={{
                width: progressWidth,
                background: "rgba(255,255,255,0.25)",
                borderRadius: 1,
              }}
            />
          )}
        </div>
        {/* Left ear */}
        <div
          className="absolute"
          style={{
            left: 0,
            bottom: -4,
            width: 0, height: 0,
            borderLeft: `5px solid ${isCritical ? "var(--color-critical, #e53e3e)" : "var(--color-summary-bar, #0d4d4d)"}`,
            borderRight: "5px solid transparent",
            borderTop: `4px solid ${isCritical ? "var(--color-critical, #e53e3e)" : "var(--color-summary-bar, #0d4d4d)"}`,
          }}
        />
        {/* Right ear */}
        <div
          className="absolute"
          style={{
            right: 0,
            bottom: -4,
            width: 0, height: 0,
            borderRight: `5px solid ${isCritical ? "var(--color-critical, #e53e3e)" : "var(--color-summary-bar, #0d4d4d)"}`,
            borderLeft: "5px solid transparent",
            borderTop: `4px solid ${isCritical ? "var(--color-critical, #e53e3e)" : "var(--color-summary-bar, #0d4d4d)"}`,
          }}
        />
      </div>
    );
  }

  // ── Normal task bar ────────────────────────────────────────
  return (
    <div
      className={`absolute cursor-pointer transition-shadow duration-150 ${
        isSelected ? "z-10" : ""
      }`}
      style={{
        left: barLeft,
        top: BAR_TOP_OFFSET,
        width: barWidth,
        height: BAR_HEIGHT,
      }}
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
    >
      {/* Bar body */}
      <div
        className="relative h-full w-full overflow-hidden"
        style={{
          background: isCritical
            ? "linear-gradient(180deg, #ef5350 0%, #e53e3e 100%)"
            : "linear-gradient(180deg, #3ecec8 0%, #2dbdb6 100%)",
          borderRadius: 4,
          boxShadow: isSelected
            ? "0 0 0 2px rgba(45,189,182,0.6), 0 2px 8px rgba(0,0,0,0.15)"
            : "0 1px 3px rgba(0,0,0,0.1)",
        }}
      >
        {/* Progress fill */}
        {progressWidth > 0 && (
          <div
            className="absolute left-0 top-0 h-full"
            style={{
              width: progressWidth,
              background: isCritical
                ? "rgba(0,0,0,0.15)"
                : "rgba(0,0,0,0.12)",
              borderRadius: "4px 0 0 4px",
            }}
          />
        )}

        {/* Bar label (if wide enough) */}
        {barWidth > 60 && (
          <div className="absolute inset-0 flex items-center px-2">
            <span className="truncate text-[10px] font-medium text-white drop-shadow-sm">
              {task.name}
            </span>
          </div>
        )}
      </div>

      {/* Deadline marker */}
      {task.deadline && (() => {
        const dx = dateToX(new Date(task.deadline), dateRange.refStart, pxPerDay) - barLeft;
        const isViolated = finishDate > new Date(task.deadline);
        return (
          <div
            className="absolute"
            style={{
              left: dx,
              top: -3,
              width: 0,
              height: 0,
              borderLeft: "4px solid transparent",
              borderRight: "4px solid transparent",
              borderTop: `7px solid ${isViolated ? "var(--color-critical, #e53e3e)" : "var(--color-deadline, #d69e2e)"}`,
              zIndex: 5,
            }}
            title={`Deadline: ${new Date(task.deadline).toLocaleDateString()}${isViolated ? " (VIOLATED)" : ""}`}
          />
        );
      })()}

      {/* Constraint marker */}
      {task.constraint_type !== "ASAP" && task.constraint_date && (() => {
        const cx = dateToX(new Date(task.constraint_date), dateRange.refStart, pxPerDay) - barLeft;
        return (
          <div
            className="absolute"
            style={{
              left: cx - 3,
              bottom: -5,
              width: 0,
              height: 0,
              borderLeft: "4px solid transparent",
              borderRight: "4px solid transparent",
              borderBottom: "6px solid var(--color-constraint, #805ad5)",
              zIndex: 5,
            }}
            title={`${task.constraint_type}: ${new Date(task.constraint_date).toLocaleDateString()}`}
          />
        );
      })()}
    </div>
  );
}

export const GanttRow = memo(GanttRowInner, (prev, next) => {
  return (
    prev.task === next.task &&
    prev.isSelected === next.isSelected &&
    prev.pxPerDay === next.pxPerDay &&
    prev.dateRange === next.dateRange
  );
});
