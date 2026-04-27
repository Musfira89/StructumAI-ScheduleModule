"use client";

import type { ScheduleBaselineTask } from "@/types";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";
import { formatDuration, formatGridDate } from "@/lib/grid-helpers";

interface BaselineBarProps {
  baselineTask: ScheduleBaselineTask;
  dateRange: GanttDateRange;
  pxPerDay: number;
  hoursPerDay: number;
  isMilestone?: boolean;
}

export function BaselineBar({
  baselineTask,
  dateRange,
  pxPerDay,
  hoursPerDay,
  isMilestone,
}: BaselineBarProps) {
  if (!baselineTask.baseline_start && !baselineTask.baseline_finish) return null;

  const start = baselineTask.baseline_start
    ? new Date(baselineTask.baseline_start)
    : new Date(baselineTask.baseline_finish!);
  const finish = baselineTask.baseline_finish
    ? new Date(baselineTask.baseline_finish)
    : start;
  const left = dateToX(start, dateRange.refStart, pxPerDay);
  const width = Math.max(2, dateToX(finish, dateRange.refStart, pxPerDay) - left);
  const title = [
    `Baseline: ${baselineTask.task_name}`,
    `${formatGridDate(baselineTask.baseline_start)} - ${formatGridDate(baselineTask.baseline_finish)}`,
    `Duration: ${formatDuration(baselineTask.baseline_duration_minutes, hoursPerDay)}`,
  ].join("\n");

  if (isMilestone || baselineTask.baseline_duration_minutes === 0) {
    return (
      <div
        className="absolute pointer-events-none"
        title={title}
        style={{
          left: left - 4,
          top: 22,
          width: 8,
          height: 8,
          transform: "rotate(45deg)",
          background: "#94a3b8",
          border: "1px solid white",
          borderRadius: 1,
          opacity: 0.9,
        }}
      />
    );
  }

  return (
    <div
      className="absolute pointer-events-none"
      title={title}
      style={{
        left,
        top: 23,
        width,
        height: 4,
        borderRadius: 2,
        background: "#94a3b8",
        boxShadow: "0 0 0 1px rgba(255,255,255,0.75)",
        opacity: 0.9,
      }}
    />
  );
}
