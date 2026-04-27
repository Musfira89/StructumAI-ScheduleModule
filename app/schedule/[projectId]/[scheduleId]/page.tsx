"use client";

// ═══════════════════════════════════════════════════════════════
// SCHEDULE PAGE — /schedule/[projectId]/[scheduleId]
// ═══════════════════════════════════════════════════════════════

import { use } from "react";
import Link from "next/link";
import { FolderKanban, LayoutList, Loader2 } from "lucide-react";
import { useSchedule } from "@/hooks/useSchedule";
import { useTasks, useDependencies } from "@/hooks/useTasks";
import { useCalendars } from "@/hooks/useCalendar";
import { SchedulingWorkspace } from "@/components/scheduling/Schedulingworkspace";

interface PageProps {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

export default function SchedulePage({ params }: PageProps) {
  const { projectId, scheduleId } = use(params);
  const scheduleQuery  = useSchedule(projectId, scheduleId);
  const tasksQuery     = useTasks(projectId, scheduleId);
  const depsQuery      = useDependencies(projectId, scheduleId);
  const calendarsQuery = useCalendars(projectId);

  const isLoading =
    scheduleQuery.isLoading  ||
    tasksQuery.isLoading     ||
    depsQuery.isLoading      ||
    calendarsQuery.isLoading;

  const error =
    scheduleQuery.error  ||
    tasksQuery.error     ||
    depsQuery.error      ||
    calendarsQuery.error;

  if (isLoading) {
    return (
      <div className="scheduler-shell flex flex-1 flex-col items-center justify-center gap-3">
        <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--brand-teal)" }} />
        <div className="text-sm" style={{ color: "var(--text-secondary)" }}>
          Loading schedule…
        </div>
      </div>
    );
  }

  if (error || !scheduleQuery.data) {
    return (
      <div className="scheduler-shell flex flex-1 flex-col items-center justify-center gap-4 px-8">
        <div className="text-center">
          <h2 className="text-lg font-semibold text-red-400">Failed to load schedule</h2>
          <p className="mt-2 max-w-md text-sm" style={{ color: "var(--text-tertiary)" }}>
            {(error as Error)?.message ?? "Schedule not found."}
          </p>
          <div className="mt-4 flex items-center justify-center gap-3">
            <button
              onClick={() => window.location.reload()}
              className="rounded-lg px-4 py-2 text-sm font-medium"
              style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
            >
              Retry
            </button>
            <Link
              href={`/schedule/${projectId}`}
              className="rounded-lg px-4 py-2 text-sm font-medium"
              style={{
                background: "var(--bg-panel)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-default)",
              }}
            >
              All Schedules
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const schedule       = scheduleQuery.data;
  const defaultCalendar = (calendarsQuery.data ?? []).find(
    (c) => c.id === schedule.default_calendar_id
  );

  return (
    <div className="scheduler-shell flex h-screen flex-col overflow-hidden">

      {/* Header bar */}
      <header className="scheduler-header flex h-14 shrink-0 items-center justify-between px-5">

        {/* Left — brand + project id */}
        <div className="flex items-center gap-3">
          <div className="scheduler-brand-icon flex h-8 w-8 items-center justify-center rounded-lg">
            <FolderKanban className="h-4 w-4 text-white" />
          </div>
          <div className="flex flex-col gap-0.5">
            <span
              className="text-[13px] font-semibold leading-tight tracking-tight"
              style={{ color: "var(--text-primary)" }}
            >
              Structum Scheduling
            </span>
            <span
              className="font-mono text-[10px] leading-tight"
              style={{ color: "var(--text-tertiary)" }}
            >
              {projectId.slice(0, 8)}
            </span>
          </div>
        </div>

        {/* Right — All Schedules link + current schedule badge */}
        <div className="flex items-center gap-2">
          <Link
            href={`/schedule/${projectId}`}
            title="Back to schedule list"
            className="group flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all hover:!text-[var(--brand-teal)] hover:!border-[var(--brand-teal)] hover:bg-[rgba(45,189,182,0.08)]"
            style={{
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-panel)",
            }}
          >
            <LayoutList className="h-3 w-3 transition-transform group-hover:-translate-x-0.5" />
            All Schedules
          </Link>
          <span
            className="rounded px-2 py-1 font-mono text-[10px]"
            style={{
              background: "var(--bg-panel)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {schedule.name}
          </span>
        </div>

      </header>

      {/* Workspace */}
      <SchedulingWorkspace
        projectId={projectId}
        scheduleId={scheduleId}
        projectStartDate={schedule.project_start_date}
        calendar={defaultCalendar}
        hoursPerDay={defaultCalendar?.hours_per_day ?? 8}
      />

    </div>
  );
}