"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  FolderKanban,
  LayoutTemplate,
  Link2,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useCreateSchedule, useDeleteSchedule, useSchedules } from "@/hooks/useSchedules";
import { useTemplates, useApplyTemplate } from "@/hooks/useTemplates";
import { ThemeToggle } from "@/components/ThemeToggle";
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
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function ProjectSchedulesPage({ params }: PageProps) {
  const { projectId } = use(params);
  const router = useRouter();
  const schedulesQuery = useSchedules(projectId);
  const createScheduleMutation = useCreateSchedule(projectId);
  const deleteScheduleMutation = useDeleteSchedule(projectId);
  const templatesQuery = useTemplates(projectId);
  const applyTemplateMutation = useApplyTemplate(projectId);
  const [creating, setCreating] = useState(false);
  const [createTab, setCreateTab] = useState<"blank" | "template">("blank");
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null);

  // ── Hydration guard ──────────────────────────────────────────
  // The QueryProvider hydrates the React Query cache from sessionStorage
  // inside a useEffect, which means the FIRST client render still has an
  // empty cache and matches SSR. Later renders may differ — but we
  // additionally gate any cache-dependent UI on `mounted` so that
  // anything we render is identical on the server and on the very first
  // client render. After mount we flip to the real data. This is the
  // safe pattern for mixing SSR with a client-side persisted cache.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const schedules = mounted ? schedulesQuery.data ?? [] : [];
  const showLoading = !mounted || schedulesQuery.isLoading;
  const suggestedName = useMemo(
    () => `Schedule ${String(schedules.length + 1).padStart(2, "0")}`,
    [schedules.length]
  );

  const templates = mounted ? templatesQuery.data ?? [] : [];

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

  async function executeDelete() {
    if (!confirmDelete) return;
    setDeletingId(confirmDelete.id);
    setConfirmDelete(null);
    await deleteScheduleMutation.mutateAsync(confirmDelete.id);
    setDeletingId(null);
  }

  return (
    <div className="scheduler-shell flex min-h-screen flex-col">

      {/* ── Header ── */}
      <header className="scheduler-header flex h-14 shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-3">
          <div className="scheduler-brand-icon flex h-8 w-8 items-center justify-center rounded-lg">
            <FolderKanban className="h-4 w-4 text-white" />
          </div>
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
      <main className="flex flex-1 flex-col px-6 py-8 max-w-5xl mx-auto w-full">

        {/* ── Page heading row ── */}
        <div className="flex items-center justify-between mb-8">
          <div>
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
            <div className="flex items-center gap-2">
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
          /* ── Empty state ── */
          <div
            className="flex flex-1 flex-col items-center justify-center rounded-xl min-h-[320px] text-center px-6"
            style={{ background: "var(--bg-panel)", border: "1px dashed var(--border-default)" }}
          >
            <div
              className="flex h-12 w-12 items-center justify-center rounded-xl mb-4"
              style={{ background: "rgba(45,189,182,0.10)", border: "1px solid rgba(45,189,182,0.20)" }}
            >
              <CalendarDays className="h-5 w-5" style={{ color: "var(--brand-teal)" }} />
            </div>
            <div className="text-base font-semibold mb-1" style={{ color: "var(--text-primary)" }}>
              No schedules yet
            </div>
            <p className="text-sm mb-6 max-w-xs" style={{ color: "var(--text-tertiary)" }}>
              Create your first schedule to start planning tasks and timelines.
            </p>
            <button
              type="button"
              onClick={() => { setCreating(true); setCreateTab("blank"); setName(""); setStartDate(todayIsoDate()); setSelectedTemplateId(null); }}
              className="flex items-center gap-2 rounded-lg px-4 h-9 text-sm font-semibold transition-all"
              style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--brand-teal-hover)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
            >
              <Plus className="h-3.5 w-3.5" />
              Create schedule
            </button>
          </div>

        ) : (
          /* ── Schedule list ── */
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {schedules.map((schedule) => (
              <ScheduleCard
                key={schedule.id}
                schedule={schedule}
                projectId={projectId}
                onDelete={() => requestDelete(schedule.id, schedule.name)}
                isDeleting={deletingId === schedule.id}
              />
            ))}
          </div>
        )}
      </main>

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
                  color: "#fff",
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

    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Schedule card — clean, information-first
───────────────────────────────────────────────────────────────────────────── */
function ScheduleCard({
  schedule,
  projectId,
  onDelete,
  isDeleting,
}: {
  schedule: { id: string; name: string; updated_at: string; project_start_date: string; timezone: string };
  projectId: string;
  onDelete: () => void;
  isDeleting: boolean;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <article
      className="relative rounded-xl flex flex-col overflow-hidden transition-all duration-150"
      style={{
        background: hovered ? "var(--bg-panel)" : "var(--bg-sidebar)",
        border: `1px solid ${hovered ? "var(--border-strong)" : "var(--border-default)"}`,
        boxShadow: hovered ? "var(--sched-shadow-soft)" : "none",
        transform: hovered ? "translateY(-1px)" : "none",
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Teal accent top bar */}
      <div
        className="h-0.5 w-full transition-opacity duration-150"
        style={{
          background: "linear-gradient(90deg, var(--brand-teal), var(--brand-teal-muted))",
          opacity: hovered ? 1 : 0,
        }}
      />

      <div className="flex flex-col gap-4 p-5">
        {/* Top row: name + delete */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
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

          <button
            type="button"
            onClick={onDelete}
            disabled={isDeleting}
            className="rounded-md p-1.5 transition-colors flex-shrink-0 opacity-0 group-hover:opacity-100"
            style={{
              color: "var(--text-tertiary)",
              background: "transparent",
              opacity: hovered ? 1 : 0,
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
          className="flex items-center justify-center gap-2 h-9 rounded-lg text-sm font-semibold transition-all"
          style={{
            background: hovered ? "var(--brand-teal)" : "rgba(45,189,182,0.10)",
            color: hovered ? "#0A1A1A" : "var(--brand-teal)",
            border: "1px solid",
            borderColor: hovered ? "var(--brand-teal)" : "rgba(45,189,182,0.20)",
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