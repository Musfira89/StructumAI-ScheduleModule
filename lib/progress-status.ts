import type { Task } from "@/types";

export type ProgressStatusKey = "not_started" | "in_progress" | "complete";

export interface ProgressStatus {
  key: ProgressStatusKey;
  label: string;
  description: string;
  className: string;
}

export function getProgressStatus(task: Task): ProgressStatus {
  const pct = Math.max(0, Math.min(100, Number(task.percent_complete) || 0));

  if (pct >= 100 || task.actual_finish) {
    return {
      key: "complete",
      label: "Complete",
      description: "Actual finish is set or progress is 100%.",
      className: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    };
  }

  if (pct > 0 || task.actual_start) {
    return {
      key: "in_progress",
      label: "In Progress",
      description: "Actual start or partial progress has been recorded.",
      className: "bg-blue-50 text-blue-700 ring-blue-200",
    };
  }

  return {
    key: "not_started",
    label: "Not Started",
    description: "No actual start or progress has been recorded.",
    className: "bg-slate-100 text-slate-600 ring-slate-200",
  };
}

export function progressPercent(task: Task): number {
  return Math.max(0, Math.min(100, Math.round(Number(task.percent_complete) || 0)));
}
