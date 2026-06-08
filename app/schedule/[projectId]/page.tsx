"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  FolderKanban,
  LayoutTemplate,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";

// FEATURE: cap the visible schedules at this many until the user clicks
// "Show more". Keeps the page tidy when a project accumulates a lot of
// schedules (matches the templates list behaviour).
const SCHEDULES_INITIAL_VISIBLE = 8;
import {
  useCreateSchedule,
  useDeleteAllSchedules,
  useDeleteSchedule,
  useRenameSchedule,
  useSchedules,
} from "@/hooks/useSchedules";
import { prefetchScheduleBootstrap } from "@/hooks/useSchedule";
import { useHydrated } from "@/hooks/useHydrated";
import { useTemplates, useApplyTemplate } from "@/hooks/useTemplates";
import { ThemeToggle } from "@/components/ThemeToggle";
import { EmptyState } from "@/components/EmptyState";
import type { ScheduleTemplate } from "@/types";

interface PageProps {
  params: Promise<{ projectId: string }>;
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function formatDisplayDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function timeAgo(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diff = Date.now() - date.getTime();
  if (diff < 0) return "Opened just now";
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Opened just now";
  if (mins === 1) return "Opened 1 min ago";
  if (mins < 60) return `Opened ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs === 1) return "Opened 1 hr ago";
  if (hrs < 24) return `Opened ${hrs} hr ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Opened 1 day ago";
  if (days < 30) return `Opened ${days} days ago`;
  const months = Math.floor(days / 30);
  if (months === 1) return "Opened 1 month ago";
  if (months < 12) return `Opened ${months} months ago`;
  const years = Math.floor(months / 12);
  return years === 1 ? "Opened 1 year ago" : `Opened ${years} years ago`;
}

export default function ProjectSchedulesPage({ params }: PageProps) {
  const { projectId } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const hydrated = useHydrated();
  const schedulesQuery = useSchedules(projectId);
  const createScheduleMutation = useCreateSchedule(projectId);
  const deleteScheduleMutation = useDeleteSchedule(projectId);
  const renameScheduleMutation = useRenameSchedule(projectId);
  const deleteAllSchedulesMutation = useDeleteAllSchedules(projectId);
  const templatesQuery = useTemplates(projectId);
  const applyTemplateMutation = useApplyTemplate(projectId);
  const [creating, setCreating] = useState(false);
  const [createTab, setCreateTab] = useState<"blank" | "template">("blank");
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null);
  const [renameDialog, setRenameDialog] = useState<{ id: string; name: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState<{ count: number } | null>(null);
  const schedules = hydrated ? schedulesQuery.data ?? [] : [];
  const showLoading = !hydrated || (schedulesQuery.isLoading && schedules.length === 0);
  const suggestedName = useMemo(
    () => `Schedule ${String(schedules.length + 1).padStart(2, "0")}`,
    [schedules.length]
  );
  // ── Multi-select for bulk delete ─────────────────────────────
  // Set of schedule IDs the user has checked. We deliberately use a
  // Set (not a sorted array) so the membership test in render is O(1)
  // and toggling is allocation-light. The state is reset whenever the
  // schedules list changes shape (via useEffect below) to avoid keeping
  // ghost IDs from deleted schedules.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<{ ids: string[] } | null>(null);

  // ── Show more / show less ────────────────────────────────────
  // Collapses long schedule lists so the page doesn't feel
  // overwhelming. Defaults to collapsed; expanded state survives
  // across re-renders but resets if the project changes.
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    setShowAll(false);
  }, [projectId]);
  // When the user selects a card that is currently hidden, automatically
  // expand the list so they can see the selection — otherwise the
  // "N selected" count looks confusing.
  useEffect(() => {
    if (!showAll && selectedIds.size > SCHEDULES_INITIAL_VISIBLE) {
      setShowAll(true);
    }
  }, [selectedIds, showAll]);

  const hasOverflow = schedules.length > SCHEDULES_INITIAL_VISIBLE;
  const visibleSchedules = showAll || !hasOverflow
    ? schedules
    : schedules.slice(0, SCHEDULES_INITIAL_VISIBLE);
  const hiddenCount = schedules.length - visibleSchedules.length;

  // Drop any selected IDs that no longer exist in the list (e.g. after
  // a delete completes). Avoids the "Delete N selected" button reading
  // stale counts.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const liveIds = new Set(schedules.map((s) => s.id));
      let dirty = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (liveIds.has(id)) next.add(id);
        else dirty = true;
      }
      return dirty ? next : prev;
    });
  }, [schedules]);

  function toggleSelect(scheduleId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(scheduleId)) next.delete(scheduleId);
      else next.add(scheduleId);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      if (prev.size === schedules.length) return new Set();
      return new Set(schedules.map((s) => s.id));
    });
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  function requestBulkDelete() {
    if (selectedIds.size === 0) return;
    setConfirmBulkDelete({ ids: Array.from(selectedIds) });
  }

  async function executeBulkDelete() {
    if (!confirmBulkDelete) return;
    const ids = confirmBulkDelete.ids;
    setConfirmBulkDelete(null);
    // Sequential to keep cache invalidations clean — the queue is small
    // (a handful of schedules at most) so latency is fine.
    for (const id of ids) {
      try {
        await deleteScheduleMutation.mutateAsync(id);
      } catch {
        // Continue deleting the rest; toast inside mutation surfaces error.
      }
    }
    clearSelection();
  }
  const templates = hydrated ? templatesQuery.data ?? [] : [];

  const prefetchSchedule = useCallback(
    (scheduleId: string) => {
      void router.prefetch(`/schedule/${projectId}/${scheduleId}`);
      // Skip the API prefetch if the schedules list is still being
      // freshly fetched — the hovered row's ID may be from stale cache.
      if (schedulesQuery.isFetching || schedulesQuery.isStale) return;
      void prefetchScheduleBootstrap(queryClient, projectId, scheduleId);
    },
    [
      projectId,
      queryClient,
      router,
      schedulesQuery.isFetching,
      schedulesQuery.isStale,
    ]
  );

  // Auto-prefetch the first 2 schedules' bootstrap payload so opening
  // them feels instant. CRITICAL: only prefetch after the schedules
  // query has FRESHLY fetched in this tab. Hydrated-from-sessionStorage
  // data can contain stale IDs (schedule deleted since last visit) —
  // prefetching those would fire 404s that pollute the dev logs and
  // briefly mislead React Query's cache. `dataUpdatedAt` is 0 until
  // the query actually fires a network request in this session, so
  // checking it > mount time is a reliable freshness gate.
  const mountedAtRef = useRef<number>(0);
  if (mountedAtRef.current === 0) mountedAtRef.current = Date.now();
  const schedulesFreshlyFetched =
    schedulesQuery.isFetched &&
    schedulesQuery.dataUpdatedAt >= mountedAtRef.current;
  useEffect(() => {
    if (!schedulesFreshlyFetched) return;
    for (const schedule of schedules.slice(0, 2)) {
      void prefetchScheduleBootstrap(queryClient, projectId, schedule.id);
    }
  }, [projectId, queryClient, schedules, schedulesFreshlyFetched]);

  // If the cached list is stale (or was hydrated from sessionStorage),
  // force a fresh fetch so we don't risk acting on deleted IDs — e.g.
  // when the user lands here after a 404 redirect from a stale URL.
  useEffect(() => {
    if (
      schedulesQuery.isSuccess &&
      !schedulesQuery.isFetching &&
      schedulesQuery.isStale
    ) {
      void schedulesQuery.refetch();
    }
  }, [
    schedulesQuery.isSuccess,
    schedulesQuery.isFetching,
    schedulesQuery.isStale,
    schedulesQuery.refetch,
  ]);

  async function handleCreateSchedule(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (createTab === "template" && selectedTemplateId) {
      const nextName = name.trim() || suggestedName;
      const result = await applyTemplateMutation.mutateAsync({
        templateId: selectedTemplateId,
        name: nextName,
        project_start_date: startDate,
        timezone: "UTC",
      });
      setCreating(false);
      setName("");
      setSelectedTemplateId(null);
      router.push(`/schedule/${projectId}/${result.schedule.id}`);
    } else {
      const nextName = name.trim() || suggestedName;
      const created = await createScheduleMutation.mutateAsync({
        name: nextName,
        project_start_date: startDate,
        timezone: "UTC",
      });
      setCreating(false);
      setName("");
      router.push(`/schedule/${projectId}/${created.id}`);
    }
  }

  function requestDelete(scheduleId: string, scheduleName: string) {
    setConfirmDelete({ id: scheduleId, name: scheduleName });
  }

  function requestRename(scheduleId: string, scheduleName: string) {
    setRenameDialog({ id: scheduleId, name: scheduleName });
    setRenameDraft(scheduleName);
  }

  function requestDeleteAll() {
    setConfirmDeleteAll({ count: schedules.length });
  }

  async function executeDelete() {
    if (!confirmDelete) return;
    setDeletingId(confirmDelete.id);
    setConfirmDelete(null);
    await deleteScheduleMutation.mutateAsync(confirmDelete.id);
    setDeletingId(null);
  }

  async function executeRename() {
    if (!renameDialog) return;
    const nextName = renameDraft.trim();
    if (!nextName) return;
    if (nextName === renameDialog.name) {
      setRenameDialog(null);
      return;
    }

    const target = renameDialog;
    setRenamingId(target.id);
    setRenameDialog(null);
    await renameScheduleMutation.mutateAsync({
      scheduleId: target.id,
      patch: { name: nextName },
    });
    setRenamingId(null);
  }

  async function executeDeleteAll() {
    if (!confirmDeleteAll) return;
    setConfirmDeleteAll(null);
    await deleteAllSchedulesMutation.mutateAsync();
  }

  return (
    <div className="scheduler-shell flex min-h-screen flex-col">

      {/* ── Header ── */}
      <header className="scheduler-header flex h-16 shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/sc-logo.png" alt="Structum" className="h-9 w-auto object-contain" style={{ display: "block" }} />
          <span className="text-[13px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Structum Scheduling
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <span
            className="rounded px-2 py-1 font-mono text-[10px]"
            style={{
              background: "var(--bg-panel)",
              color: "var(--text-tertiary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {projectId.slice(0, 8)}
          </span>
        </div>
      </header>

      {/* ── Main ── */}
      <main className="flex flex-1 flex-col px-4 py-6 sm:px-6 sm:py-8 max-w-6xl mx-auto w-full">

        {/* ── Page heading row ── */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between mb-8">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text-bright)" }}>
              Schedules
            </h1>
            {/* Render a stable placeholder until the cache has had a
                chance to hydrate on the client. Any text we render here
                during SSR has to be byte-identical with the first client
                render — the &nbsp; keeps the line-height stable so the
                layout doesn't jump when the count appears. */}
            <p
              className="mt-1 text-sm"
              style={{ color: "var(--text-tertiary)" }}
              suppressHydrationWarning
            >
              {showLoading
                ? " "
                : schedules.length > 0
                ? `${schedules.length} schedule${schedules.length === 1 ? "" : "s"} in this project`
                : "No schedules yet"}
            </p>
          </div>

            {!creating && (
            <div className="flex flex-wrap items-center gap-2">
              {/* Bulk selection controls — only visible once at least
                  one schedule is in the list. Select-all toggles every
                  card; "Delete (N)" deletes only the checked ones. */}
              {schedules.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="flex items-center gap-2 rounded-lg px-3 h-9 text-sm font-medium transition-all"
                    style={{
                      background: "var(--bg-panel)",
                      color: "var(--text-secondary)",
                      border: "1px solid var(--border-default)",
                    }}
                    title={
                      selectedIds.size === schedules.length
                        ? "Clear selection"
                        : "Select all schedules"
                    }
                  >
                    <span
                      className="flex h-4 w-4 items-center justify-center rounded border"
                      style={{
                        borderColor:
                          selectedIds.size === schedules.length
                            ? "var(--brand-teal)"
                            : "var(--border-strong)",
                        background:
                          selectedIds.size === schedules.length
                            ? "var(--brand-teal)"
                            : "transparent",
                      }}
                    >
                      {selectedIds.size === schedules.length && (
                        <Check className="h-3 w-3" style={{ color: "#0A1A1A" }} strokeWidth={3} />
                      )}
                    </span>
                    {selectedIds.size > 0 && selectedIds.size < schedules.length
                      ? `${selectedIds.size} selected`
                      : selectedIds.size === schedules.length
                      ? "All selected"
                      : "Select"}
                  </button>
                  {selectedIds.size > 0 && (
                    <button
                      type="button"
                      onClick={requestBulkDelete}
                      disabled={deleteScheduleMutation.isPending}
                      className="flex items-center gap-2 rounded-lg px-3 h-9 text-sm font-semibold transition-all disabled:opacity-50"
                      style={{
                        background: "rgba(245,101,101,0.10)",
                        color: "var(--color-error)",
                        border: "1px solid rgba(245,101,101,0.32)",
                      }}
                      title={`Delete ${selectedIds.size} selected schedule${selectedIds.size === 1 ? "" : "s"}`}
                    >
                      {deleteScheduleMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      Delete ({selectedIds.size})
                    </button>
                  )}
                </>
              )}
              <Link
                href={`/schedule/${projectId}/templates`}
                className="flex items-center gap-2 rounded-lg px-3 h-9 text-sm font-semibold transition-all"
                style={{
                  background: "var(--bg-panel)",
                  color: "var(--text-secondary)",
                  border: "1px solid var(--border-default)",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "var(--brand-teal)";
                  e.currentTarget.style.borderColor = "rgba(45,189,182,0.35)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "var(--text-secondary)";
                  e.currentTarget.style.borderColor = "var(--border-default)";
                }}
              >
                <LayoutTemplate className="h-3.5 w-3.5" />
                Templates
              </Link>
              {schedules.length > 0 && (
                <button
                  type="button"
                  onClick={requestDeleteAll}
                  disabled={deleteAllSchedulesMutation.isPending}
                  className="flex items-center gap-2 rounded-lg px-3 h-9 text-sm font-semibold transition-all disabled:opacity-50"
                  style={{
                    background: "var(--bg-panel)",
                    color: "var(--color-error)",
                    border: "1px solid rgba(245,101,101,0.22)",
                  }}
                >
                  {deleteAllSchedulesMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Delete All
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCreating(true);
                  setCreateTab("blank");
                  setName("");
                  setStartDate(todayIsoDate());
                  setSelectedTemplateId(null);
                }}
                className="flex items-center gap-2 rounded-lg px-4 h-9 text-sm font-semibold transition-all"
                style={{
                  background: "var(--brand-teal)",
                  color: "#0A1A1A",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "var(--brand-teal-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
              >
                <Plus className="h-3.5 w-3.5" />
                New Schedule
              </button>
            </div>
          )}
        </div>

        {/* ── Create form — inline, tabbed: Blank / From Template ── */}
        {creating && (
          <div
            className="rounded-xl mb-6 overflow-hidden"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "var(--sched-shadow-soft)",
            }}
          >
            {/* Panel header + tabs */}
            <div
              className="flex items-center justify-between px-5 pt-4 pb-0"
            >
              <div className="flex items-center gap-1">
                {(["blank", "template"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setCreateTab(tab);
                      setSelectedTemplateId(null);
                    }}
                    className="relative px-3 py-2 text-sm font-semibold transition-colors rounded-t-lg"
                    style={{
                      color: createTab === tab ? "var(--brand-teal)" : "var(--text-tertiary)",
                      background: createTab === tab ? "rgba(45,189,182,0.06)" : "transparent",
                    }}
                  >
                    {tab === "blank" ? "Blank Schedule" : "From Template"}
                    {createTab === tab && (
                      <div
                        className="absolute bottom-0 left-3 right-3 h-0.5 rounded-full"
                        style={{ background: "var(--brand-teal)" }}
                      />
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded p-1 transition-colors"
                style={{ color: "var(--text-tertiary)" }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "var(--text-primary)")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text-tertiary)")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="h-px"
              style={{ background: "var(--border-subtle)" }}
            />

            <div className="p-5">
              {/* ── Template picker grid ── */}
              {createTab === "template" && (
                <div className="mb-4">
                  {templatesQuery.isLoading ? (
                    <div className="flex items-center justify-center gap-2 py-8">
                      <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--brand-teal)" }} />
                      <span className="text-sm" style={{ color: "var(--text-tertiary)" }}>Loading templates…</span>
                    </div>
                  ) : templates.length === 0 ? (
                    <div
                      className="flex flex-col items-center justify-center py-8 rounded-lg text-center"
                      style={{ background: "var(--bg-sidebar)", border: "1px dashed var(--border-default)" }}
                    >
                      <Copy className="h-5 w-5 mb-2" style={{ color: "var(--text-tertiary)" }} />
                      <div className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>
                        No templates yet
                      </div>
                      <p className="text-xs mt-1 max-w-[240px]" style={{ color: "var(--text-tertiary)" }}>
                        Open a schedule and use &ldquo;Save as Template&rdquo; from the toolbar menu to create one.
                      </p>
                    </div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {templates.map((tpl) => (
                        <TemplatePickerCard
                          key={tpl.id}
                          template={tpl}
                          isSelected={selectedTemplateId === tpl.id}
                          onSelect={() => {
                            setSelectedTemplateId(tpl.id);
                            if (!name.trim()) setName(tpl.name);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ── Common form: name + start date + submit ── */}
              <form
                className="flex flex-wrap gap-3 items-end"
                onSubmit={handleCreateSchedule}
              >
                {/* Name */}
                <div className="flex flex-col gap-1.5 flex-1 min-w-[180px]">
                  <label className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                    Name
                  </label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={suggestedName}
                    className="h-9 rounded-lg px-3 text-sm outline-none transition-all"
                    style={{
                      background: "var(--bg-input)",
                      border: "1px solid var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-teal)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>

                {/* Start date */}
                <div className="flex flex-col gap-1.5 w-[160px]">
                  <label className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                    Start date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-9 rounded-lg px-3 text-sm outline-none transition-all"
                    style={{
                      background: "var(--bg-input)",
                      border: "1px solid var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-teal)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                    required
                  />
                </div>

                {/* Actions */}
                <button
                  type="submit"
                  disabled={
                    createScheduleMutation.isPending ||
                    applyTemplateMutation.isPending ||
                    (createTab === "template" && !selectedTemplateId)
                  }
                  className="h-9 px-5 rounded-lg text-sm font-semibold flex items-center gap-2 transition-all disabled:opacity-50"
                  style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
                  onMouseEnter={(e) => {
                    if (!e.currentTarget.disabled) e.currentTarget.style.background = "var(--brand-teal-hover)";
                  }}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
                >
                  {createScheduleMutation.isPending || applyTemplateMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {createTab === "template" ? "Create from Template" : "Create"}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ── States ──
            `showLoading` covers both the genuine fetch-in-flight state
            AND the pre-mount window where SSR hasn't yet been replaced
            by the cache-aware client render. The branches below are
            therefore safe to render dynamic data in. */}
        {showLoading ? (
          <div
            className="flex flex-1 items-center justify-center gap-3 rounded-xl min-h-[280px]"
            style={{ background: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
            suppressHydrationWarning
          >
            <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--brand-teal)" }} />
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>
              Loading schedules…
            </span>
          </div>

        ) : schedulesQuery.isError ? (
          <div
            className="rounded-xl px-6 py-8"
            style={{ background: "var(--bg-panel)", border: "1px solid var(--border-default)" }}
          >
            <div className="text-sm font-semibold" style={{ color: "var(--color-error)" }}>
              Could not load schedules
            </div>
            <p className="mt-1 text-sm" style={{ color: "var(--text-tertiary)" }}>
              Check the API connection and try refreshing.
            </p>
          </div>

        ) : schedules.length === 0 ? (
          /* ── Empty state — uses the shared EmptyState component
             with a custom illustration for the schedules surface. */
          <EmptyState
            variant="schedules"
            title="No schedules yet"
            description="Create your first schedule to start planning tasks and timelines. You can begin from a blank slate or apply a template."
            action={{
              label: "Create schedule",
              icon: <Plus className="h-3.5 w-3.5" />,
              onClick: () => {
                setCreating(true);
                setCreateTab("blank");
                setName("");
                setStartDate(todayIsoDate());
                setSelectedTemplateId(null);
              },
            }}
            secondaryAction={
              templates.length > 0
                ? {
                    label: "Browse templates",
                    onClick: () => {
                      setCreating(true);
                      setCreateTab("template");
                    },
                  }
                : undefined
            }
          />

        ) : (
          /* ── Schedule list ── */
          <>
            <div
              className="grid gap-3"
              style={{
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
              }}
            >
              {visibleSchedules.map((schedule) => (
                <ScheduleCard
                  key={schedule.id}
                  schedule={schedule}
                  projectId={projectId}
                  onPrefetch={() => prefetchSchedule(schedule.id)}
                  onRename={() => requestRename(schedule.id, schedule.name)}
                  onDelete={() => requestDelete(schedule.id, schedule.name)}
                  isDeleting={deletingId === schedule.id}
                  isRenaming={renamingId === schedule.id}
                  isSelected={selectedIds.has(schedule.id)}
                  onToggleSelect={() => toggleSelect(schedule.id)}
                />
              ))}
            </div>

            {/* FEATURE: Show more / Show less toggle. Only rendered when
                the project has more schedules than the initial cap, so
                small projects don't see a useless button. */}
            {hasOverflow && (
              <div className="mt-5 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  className="flex items-center gap-2 rounded-lg px-4 h-9 text-sm font-semibold transition-all"
                  style={{
                    background: "var(--bg-panel)",
                    color: "var(--brand-teal)",
                    border: "1px solid rgba(45,189,182,0.30)",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(45,189,182,0.08)";
                    e.currentTarget.style.borderColor = "var(--brand-teal)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "var(--bg-panel)";
                    e.currentTarget.style.borderColor = "rgba(45,189,182,0.30)";
                  }}
                  aria-expanded={showAll}
                >
                  {showAll ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      Show less
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      Show {hiddenCount} more
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {renameDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setRenameDialog(null)}
        >
          <div
            className="w-full max-w-md rounded-xl p-6"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-4">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg flex-shrink-0"
                style={{ background: "rgba(45,189,182,0.12)", border: "1px solid rgba(45,189,182,0.20)" }}
              >
                <Pencil className="h-5 w-5" style={{ color: "var(--brand-teal)" }} />
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                  Rename schedule
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                  Update how this schedule appears across the project
                </div>
              </div>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                Schedule name
              </span>
              <input
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                autoFocus
                maxLength={255}
                className="scheduler-input h-10 rounded-lg px-3 text-sm"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void executeRename();
                  }
                }}
              />
            </label>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setRenameDialog(null)}
                className="h-9 px-4 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: "var(--bg-input)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-default)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeRename()}
                disabled={!renameDraft.trim() || renameScheduleMutation.isPending}
                className="h-9 px-4 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                style={{
                  background: "var(--brand-teal)",
                  color: "#0A1A1A",
                }}
              >
                {renameScheduleMutation.isPending ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Saving...
                  </span>
                ) : (
                  "Save name"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Confirmation Dialog ── */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setConfirmDelete(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl p-6"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-4">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg flex-shrink-0"
                style={{ background: "rgba(245,101,101,0.12)", border: "1px solid rgba(245,101,101,0.20)" }}
              >
                <Trash2 className="h-5 w-5" style={{ color: "var(--color-error)" }} />
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                  Delete schedule
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                  This action cannot be undone
                </div>
              </div>
            </div>
            <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
              Are you sure you want to delete{" "}
              <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                &ldquo;{confirmDelete.name}&rdquo;
              </span>
              ? All tasks and dependencies will be permanently removed.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 px-4 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: "var(--bg-input)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-default)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeDelete}
                className="h-9 px-4 rounded-lg text-sm font-semibold transition-colors"
                style={{
                  background: "var(--color-error)",
                  color: "var(--danger-solid-fg)",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.9")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmBulkDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setConfirmBulkDelete(null)}
        >
          <div
            className="w-full max-w-md rounded-xl p-6"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-4">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg flex-shrink-0"
                style={{ background: "rgba(245,101,101,0.12)", border: "1px solid rgba(245,101,101,0.20)" }}
              >
                <Trash2 className="h-5 w-5" style={{ color: "var(--color-error)" }} />
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                  Delete selected schedules
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                  This action cannot be undone
                </div>
              </div>
            </div>
            <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
              Delete{" "}
              <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                {confirmBulkDelete.ids.length}
              </span>{" "}
              schedule{confirmBulkDelete.ids.length === 1 ? "" : "s"}? All tasks
              and dependencies in these schedules will be permanently removed.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(null)}
                className="h-9 px-4 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: "var(--bg-input)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-default)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeBulkDelete()}
                disabled={deleteScheduleMutation.isPending}
                className="h-9 px-4 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                style={{
                  background: "var(--color-error)",
                  color: "var(--danger-solid-fg)",
                }}
              >
                {deleteScheduleMutation.isPending ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </span>
                ) : (
                  `Delete ${confirmBulkDelete.ids.length}`
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteAll && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setConfirmDeleteAll(null)}
        >
          <div
            className="w-full max-w-md rounded-xl p-6"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-4">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg flex-shrink-0"
                style={{ background: "rgba(245,101,101,0.12)", border: "1px solid rgba(245,101,101,0.20)" }}
              >
                <Trash2 className="h-5 w-5" style={{ color: "var(--color-error)" }} />
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                  Delete all schedules
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                  This removes every active schedule in this project
                </div>
              </div>
            </div>
            <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
              Are you sure you want to delete all{" "}
              <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                {confirmDeleteAll.count}
              </span>{" "}
              schedules from this project? These workspaces will be archived so you can start clean.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(null)}
                className="h-9 px-4 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: "var(--bg-input)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-default)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeDeleteAll()}
                disabled={deleteAllSchedulesMutation.isPending}
                className="h-9 px-4 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                style={{
                  background: "var(--color-error)",
                  color: "var(--danger-solid-fg)",
                }}
              >
                {deleteAllSchedulesMutation.isPending ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </span>
                ) : (
                  "Delete all"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Schedule card — clean, information-first
───────────────────────────────────────────────────────────────────────────── */
function ScheduleCard({
  schedule,
  projectId,
  onPrefetch,
  onRename,
  onDelete,
  isDeleting,
  isRenaming,
  isSelected,
  onToggleSelect,
}: {
  schedule: { id: string; name: string; updated_at: string; project_start_date: string; timezone: string };
  projectId: string;
  onPrefetch: () => void;
  onRename: () => void;
  onDelete: () => void;
  isDeleting: boolean;
  isRenaming: boolean;
  isSelected: boolean;
  onToggleSelect: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <article
      className="relative rounded-xl flex flex-col overflow-hidden transition-all duration-150"
      style={{
        background: isSelected
          ? "rgba(45,189,182,0.08)"
          : hovered
          ? "var(--schedule-card-hover-bg, var(--bg-panel))"
          : "var(--schedule-card-bg, var(--bg-sidebar))",
        border: `1px solid ${
          isSelected
            ? "var(--brand-teal)"
            : hovered
            ? "var(--schedule-card-hover-border, var(--border-strong))"
            : "var(--schedule-card-border, var(--border-default))"
        }`,
        boxShadow: hovered
          ? "var(--schedule-card-hover-shadow, var(--sched-shadow-soft))"
          : "none",
        transform: hovered
          ? "var(--schedule-card-hover-transform, translateY(-1px))"
          : "none",
      }}
      onMouseEnter={() => {
        setHovered(true);
        onPrefetch();
      }}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Selection checkbox — appears on hover or when card is selected.
          Clicking it does NOT navigate (stop-propagation on the wrapper)
          so the user can multi-select without opening a workspace. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          onToggleSelect();
        }}
        aria-pressed={isSelected}
        aria-label={
          isSelected
            ? `Deselect ${schedule.name}`
            : `Select ${schedule.name} for bulk actions`
        }
        title={isSelected ? "Deselect" : "Select for bulk delete"}
        className="absolute top-3 left-3 z-20 flex h-5 w-5 items-center justify-center rounded transition-opacity"
        style={{
          opacity: 1,
          background: isSelected ? "var(--brand-teal)" : "var(--bg-input)",
          border: `1.5px solid ${
            isSelected ? "var(--brand-teal)" : "var(--border-strong)"
          }`,
        }}
      >
        {isSelected && (
          <Check className="h-3 w-3" style={{ color: "#0A1A1A" }} strokeWidth={3} />
        )}
      </button>
      {/* Teal accent top bar */}
      <div
        className="h-0.5 w-full transition-opacity duration-150"
        style={{
          background: "linear-gradient(90deg, var(--brand-teal), var(--brand-teal-muted))",
          opacity: hovered ? "var(--schedule-card-accent-opacity, 1)" : 0,
        }}
      />

      <div className="flex flex-col gap-4 p-5">
        {/* Top row: name + actions */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 pl-7">
            <div
              className="truncate text-[15px] font-semibold leading-tight"
              style={{ color: "var(--text-bright)" }}
            >
              {schedule.name}
            </div>
            <div
              className="flex items-center gap-1 mt-1 text-[11px]"
              style={{ color: "var(--text-tertiary)" }}
            >
              <Clock className="h-3 w-3" />
              <span>{timeAgo(schedule.updated_at)}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={onRename}
              disabled={isRenaming}
              className="rounded-md p-1.5 transition-colors"
              style={{
                color: "var(--text-tertiary)",
                background: "transparent",
                opacity: hovered ? 1 : 0.72,
                transition: "opacity 150ms, color 150ms, background 150ms",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = "var(--brand-teal)";
                e.currentTarget.style.background = "rgba(45,189,182,0.10)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "var(--text-tertiary)";
                e.currentTarget.style.background = "transparent";
              }}
              title="Rename schedule"
            >
              {isRenaming ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Pencil className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onDelete}
              disabled={isDeleting}
              className="rounded-md p-1.5 transition-colors"
              style={{
                color: "var(--text-tertiary)",
                background: "transparent",
                opacity: hovered ? 1 : 0.72,
                transition: "opacity 150ms, color 150ms, background 150ms",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = "var(--color-error)";
                e.currentTarget.style.background = "rgba(245,101,101,0.10)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "var(--text-tertiary)";
                e.currentTarget.style.background = "transparent";
              }}
              title="Delete schedule"
            >
              {isDeleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Meta row */}
        <div
          className="flex items-center gap-4 text-xs"
          style={{ color: "var(--text-secondary)" }}
        >
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
              Start
            </span>
            <span>{formatDisplayDate(schedule.project_start_date)}</span>
          </div>
          <div
            className="w-px h-8 self-center"
            style={{ background: "var(--border-subtle)" }}
          />
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
              Timezone
            </span>
            <span>{schedule.timezone}</span>
          </div>
        </div>

        {/* Open button — full width */}
        <Link
          href={`/schedule/${projectId}/${schedule.id}`}
          onFocus={onPrefetch}
          className="flex items-center justify-center gap-2 h-9 rounded-lg text-sm font-semibold transition-all"
          style={{
            background: hovered
              ? "var(--schedule-card-open-bg-hover, var(--brand-teal))"
              : "var(--schedule-card-open-bg, rgba(45,189,182,0.10))",
            color: hovered
              ? "var(--schedule-card-open-color-hover, #0A1A1A)"
              : "var(--schedule-card-open-color, var(--brand-teal))",
            border: "1px solid",
            borderColor: hovered
              ? "var(--schedule-card-open-border-hover, var(--brand-teal))"
              : "var(--schedule-card-open-border, rgba(45,189,182,0.20))",
          }}
        >
          Open Workspace
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </article>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Template picker card — selectable card for the "From Template" tab
───────────────────────────────────────────────────────────────────────────── */
function TemplatePickerCard({
  template,
  isSelected,
  onSelect,
}: {
  template: ScheduleTemplate;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  const categoryColors: Record<string, string> = {
    Commercial: "#3b82f6",
    Residential: "#22c55e",
    Renovation: "#f59e0b",
    Infrastructure: "#8b5cf6",
    Industrial: "#ef4444",
    Interior: "#ec4899",
    Custom: "#6b7280",
  };
  const catColor = categoryColors[template.category] ?? categoryColors.Custom;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="relative flex flex-col rounded-lg p-3.5 text-left transition-all duration-150"
      style={{
        background: isSelected
          ? "rgba(45,189,182,0.08)"
          : hovered
          ? "var(--bg-sidebar)"
          : "transparent",
        border: `1.5px solid ${
          isSelected ? "var(--brand-teal)" : hovered ? "var(--border-strong)" : "var(--border-default)"
        }`,
        outline: isSelected ? "1px solid rgba(45,189,182,0.25)" : "none",
        outlineOffset: "1px",
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Selected indicator */}
      {isSelected && (
        <div
          className="absolute top-2.5 right-2.5 flex h-5 w-5 items-center justify-center rounded-full"
          style={{ background: "var(--brand-teal)" }}
        >
          <Check className="h-3 w-3 text-white" strokeWidth={3} />
        </div>
      )}

      {/* Category badge */}
      <span
        className="inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider mb-2"
        style={{
          background: `${catColor}18`,
          color: catColor,
          border: `1px solid ${catColor}30`,
        }}
      >
        {template.category}
      </span>

      {/* Name */}
      <div
        className="text-sm font-semibold leading-tight truncate"
        style={{ color: "var(--text-bright)" }}
      >
        {template.name}
      </div>

      {/* Description */}
      {template.description && (
        <div
          className="text-xs mt-1 leading-relaxed"
          style={{
            color: "var(--text-tertiary)",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {template.description}
        </div>
      )}

      {/* Stats */}
      <div
        className="flex items-center gap-3 mt-2.5 text-[11px]"
        style={{ color: "var(--text-tertiary)" }}
      >
        <span className="flex items-center gap-1">
          <FileText className="h-3 w-3" />
          {template.task_count} task{template.task_count !== 1 ? "s" : ""}
        </span>
        <span className="flex items-center gap-1">
          <Link2 className="h-3 w-3" />
          {template.dependency_count} dep{template.dependency_count !== 1 ? "s" : ""}
        </span>
        {template.is_builtin && (
          <span
            className="rounded px-1.5 py-px text-[9px] font-bold uppercase"
            style={{
              background: "rgba(45,189,182,0.12)",
              color: "var(--brand-teal)",
              border: "1px solid rgba(45,189,182,0.20)",
            }}
          >
            Built-in
          </span>
        )}
      </div>
    </button>
  );
}
