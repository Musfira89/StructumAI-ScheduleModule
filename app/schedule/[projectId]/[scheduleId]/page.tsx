"use client";

// ═══════════════════════════════════════════════════════════════
// SCHEDULE PAGE — /schedule/[projectId]/[scheduleId]
// ═══════════════════════════════════════════════════════════════

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FolderKanban, LayoutList, Loader2 } from "lucide-react";
import { useSchedule } from "@/hooks/useSchedule";
import { useTasks, useDependencies } from "@/hooks/useTasks";
import { useCalendars } from "@/hooks/useCalendar";
import { SchedulingWorkspace } from "@/components/scheduling/Schedulingworkspace";
import { ThemeToggle } from "@/components/ThemeToggle";

interface PageProps {
  params: Promise<{ projectId: string; scheduleId: string }>;
}

function isNotFoundError(err: unknown): boolean {
  return (err as { response?: { status?: number } } | null | undefined)
    ?.response?.status === 404;
}

export default function SchedulePage({ params }: PageProps) {
  const { projectId, scheduleId } = use(params);
  const router         = useRouter();
  const queryClient    = useQueryClient();
  const scheduleQuery  = useSchedule(projectId, scheduleId);
  const tasksQuery     = useTasks(projectId, scheduleId);
  const depsQuery      = useDependencies(projectId, scheduleId);
  const calendarsQuery = useCalendars(projectId);

  // Hydration guard — same reasoning as the list page. Until the cache
  // has had a chance to hydrate from sessionStorage, behave as though we
  // are still loading so the SSR'd HTML and the first client render are
  // identical.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const isLoading =
    !mounted                 ||
    scheduleQuery.isLoading  ||
    tasksQuery.isLoading     ||
    depsQuery.isLoading      ||
    calendarsQuery.isLoading;

  const error =
    scheduleQuery.error  ||
    tasksQuery.error     ||
    depsQuery.error      ||
    calendarsQuery.error;

  // If the schedule itself 404s (deleted, stale URL, JSON store reset),
  // evict every cached query for that schedule so the failed entries
  // don't get persisted to sessionStorage — otherwise the next load
  // would replay the same 404s. Then bounce to the schedule list with
  // a toast. The `redirected` ref makes this idempotent across the
  // multiple renders that React commits during the redirect.
  const scheduleNotFound = isNotFoundError(scheduleQuery.error);
  const redirected = useRef(false);
  useEffect(() => {
    if (!scheduleNotFound || redirected.current) return;
    redirected.current = true;
    // Drop every cached query keyed off this schedule — they're either
    // already a 404 or about to become one. Leaving them alive lets a
    // stale Failed-State linger in sessionStorage and replay on the
    // next visit. We also INVALIDATE the project's schedule list so
    // that when the list page re-mounts on the redirect, it refetches
    // the truth from the server (otherwise a previously-cached list
    // could keep showing a row that no longer exists, which is what
    // started this loop in the first place).
    queryClient.removeQueries({ queryKey: ["schedule", projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["tasks", projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["dependencies", projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["baseline", projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["views", projectId, scheduleId] });
    queryClient.invalidateQueries({ queryKey: ["schedules", projectId] });
    toast.error("Schedule not found — it may have been deleted.", {
      id: `sched-404-${scheduleId}`,
    });
    router.replace(`/schedule/${projectId}`);
  }, [scheduleNotFound, projectId, scheduleId, queryClient, router]);

  // While we redirect away from a 404'd schedule, render the same
  // loading shell rather than briefly flashing the error page.
  if (isLoading || scheduleNotFound) {
    return (
      <div className="scheduler-shell flex flex-1 flex-col items-center justify-center gap-3">
        <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--brand-teal)" }} />
        <div className="text-sm" style={{ color: "var(--text-secondary)" }}>
          {scheduleNotFound ? "Returning to schedules…" : "Loading schedule…"}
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

        {/* Right — theme toggle + All Schedules link + current schedule badge */}
        <div className="flex items-center gap-2">
          <ThemeToggle />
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