"use client";

// ═══════════════════════════════════════════════════════════════
// SCHEDULE PAGE — /schedule/[projectId]/[scheduleId]
// ═══════════════════════════════════════════════════════════════

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FolderKanban, LayoutList, Loader2, Pencil, Check, X } from "lucide-react";
import { useSchedule, useUpdateSchedule } from "@/hooks/useSchedule";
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
  const router      = useRouter();
  const queryClient = useQueryClient();

  // ── Data queries ────────────────────────────────────────────
  const scheduleQuery  = useSchedule(projectId, scheduleId);
  const tasksQuery     = useTasks(projectId, scheduleId);
  const depsQuery      = useDependencies(projectId, scheduleId);
  const calendarsQuery = useCalendars(projectId);

  // ── Hydration guard ─────────────────────────────────────────
  // Until the cache has had a chance to hydrate from sessionStorage,
  // behave as though we are still loading so the SSR'd HTML and the
  // first client render are identical.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ── Inline schedule name editing ─────────────────────────────
  // ALL hooks must be declared unconditionally before any early
  // return — this is required by the Rules of Hooks.
  const updateScheduleMutation = useUpdateSchedule(projectId, scheduleId);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue]     = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Sync the local name field whenever the server data arrives or changes.
  // We only overwrite if the user is not actively editing to avoid clobbering
  // in-flight keystrokes.
  useEffect(() => {
    if (scheduleQuery.data && !editingName) {
      setNameValue(scheduleQuery.data.name);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleQuery.data?.name]);

  const startEditName = useCallback(() => {
    setNameValue(scheduleQuery.data?.name ?? "");
    setEditingName(true);
    setTimeout(() => nameInputRef.current?.select(), 0);
  }, [scheduleQuery.data?.name]);

  const commitName = useCallback(() => {
    const trimmed = nameValue.trim();
    if (!trimmed) { setEditingName(false); return; }
    if (trimmed === scheduleQuery.data?.name) { setEditingName(false); return; }
    updateScheduleMutation.mutate({ name: trimmed });
    setEditingName(false);
  }, [nameValue, scheduleQuery.data?.name, updateScheduleMutation]);

  const cancelName = useCallback(() => {
    setNameValue(scheduleQuery.data?.name ?? "");
    setEditingName(false);
  }, [scheduleQuery.data?.name]);

  // ── 404 redirect ─────────────────────────────────────────────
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
    queryClient.removeQueries({ queryKey: ["schedule",      projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["tasks",         projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["dependencies",  projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["baseline",      projectId, scheduleId] });
    queryClient.removeQueries({ queryKey: ["views",         projectId, scheduleId] });
    queryClient.invalidateQueries({ queryKey: ["schedules", projectId] });
    toast.error("Schedule not found — it may have been deleted.", {
      id: `sched-404-${scheduleId}`,
    });
    router.replace(`/schedule/${projectId}`);
  }, [scheduleNotFound, projectId, scheduleId, queryClient, router]);

  // ── Derived loading / error state ────────────────────────────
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

  // ── Conditional renders (after all hooks) ────────────────────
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

  // Schedule is loaded — safe to read .data directly
  const schedule        = scheduleQuery.data;
  const defaultCalendar = (calendarsQuery.data ?? []).find(
    (c) => c.id === schedule.default_calendar_id
  );

  // ── Render ───────────────────────────────────────────────────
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

        {/* Right — theme toggle + All Schedules link + editable schedule name */}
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

          {/* Schedule name — click pencil or double-click to rename */}
          {editingName ? (
            <div className="flex items-center gap-1">
              <input
                ref={nameInputRef}
                value={nameValue}
                onChange={(e) => setNameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitName();
                  if (e.key === "Escape") cancelName();
                }}
                onBlur={commitName}
                maxLength={80}
                className="rounded border px-2 py-0.5 text-[12px] font-semibold outline-none"
                style={{
                  background: "var(--bg-input)",
                  borderColor: "var(--brand-teal)",
                  color: "var(--text-primary)",
                  boxShadow: "0 0 0 2px rgba(45,189,182,0.18)",
                  width: Math.max(120, nameValue.length * 8),
                }}
                autoFocus
              />
              <button
                type="button"
                onClick={commitName}
                title="Save name"
                className="flex h-6 w-6 items-center justify-center rounded"
                style={{ color: "var(--brand-teal)" }}
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={cancelName}
                title="Cancel"
                className="flex h-6 w-6 items-center justify-center rounded"
                style={{ color: "var(--text-tertiary)" }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="group flex items-center gap-1.5">
              <button
                type="button"
                onDoubleClick={startEditName}
                title="Double-click to rename schedule"
                className="rounded px-2 py-1 text-[12px] font-semibold transition-colors group-hover:border-[var(--brand-teal)]"
                style={{
                  background: "var(--bg-panel)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-subtle)",
                  maxWidth: 200,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {schedule.name}
              </button>
              <button
                type="button"
                onClick={startEditName}
                title="Rename schedule"
                className="flex h-6 w-6 items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100"
                style={{ color: "var(--text-tertiary)" }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "var(--brand-teal)")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text-tertiary)")}
              >
                <Pencil className="h-3 w-3" />
              </button>
            </div>
          )}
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
