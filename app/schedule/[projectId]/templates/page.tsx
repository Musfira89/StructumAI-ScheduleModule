"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  FolderKanban,
  Loader2,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react";

// FEATURE: cap visible templates until the user clicks "Show more" so
// the page stays tidy when a project accumulates a lot of templates.
const TEMPLATES_INITIAL_VISIBLE = 8;
import { useTemplates, useDeleteTemplate, useApplyTemplate } from "@/hooks/useTemplates";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ProjectSwitcher } from "@/app/components/ProjectSwitcher";
import type { ScheduleTemplate, TemplateBlueprintTask } from "@/types";

interface PageProps {
  params: Promise<{ projectId: string }>;
}

// ── Utility helpers ────────────────────────────────────────────

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

/** Minutes → "Xd", "Xw", or "~Xmo" (8 h/day, 5 d/week) */
function fmtDays(minutes: number): string {
  const days = Math.round(minutes / 480);
  if (days <= 0) return "0d";
  if (days < 10) return `${days}d`;
  const weeks = Math.round(days / 5);
  if (weeks < 10) return `${weeks}w`;
  const months = Math.round(weeks / 4.3);
  return `~${months}mo`;
}

/**
 * Estimate total project duration from the template.
 * Uses the sum of outline_level-0 (phase) durations as the
 * rough sequential total — a useful heuristic for construction schedules.
 */
function estimateDuration(template: ScheduleTemplate): string {
  const phases = template.tasks.filter(
    (t) => t.outline_level === 0 && !t.is_milestone
  );
  const totalMin = phases.reduce((s, t) => s + t.duration_minutes, 0);
  // Fall back to summing all leaf tasks if no phases defined
  const leafMin = template.tasks
    .filter((t) => !t.is_milestone)
    .reduce((s, t) => s + t.duration_minutes, 0);
  return fmtDays(totalMin || leafMin);
}

// All templates use the brand teal — no per-category rainbow.
// Construction users want clarity, not color coding.
const BRAND_TEAL = "#2DBDB6";

/**
 * Mini Gantt thumbnail — proportional phase bars in graduated teal tones.
 * Phases = tasks at outline_level 0.
 */
function MiniGantt({ tasks }: { tasks: TemplateBlueprintTask[] }) {
  const phases = tasks.filter((t) => t.outline_level === 0 && !t.is_milestone && t.duration_minutes > 0);
  const source = phases.length > 0
    ? phases
    : tasks.filter((t) => !t.is_milestone && t.duration_minutes > 0).slice(0, 8);
  if (source.length === 0) return null;

  const total = source.reduce((s, t) => s + t.duration_minutes, 0);
  // Graduated opacities of teal — same hue, different intensity.
  const opacities = [1, 0.75, 0.55, 0.40, 0.65, 0.85, 0.50, 0.70];

  return (
    <div
      className="flex w-full rounded overflow-hidden"
      style={{ height: 5, gap: 1 }}
      title="Phase distribution"
    >
      {source.map((t, i) => (
        <div
          key={t.ref_id}
          style={{
            flex: t.duration_minutes / total,
            background: BRAND_TEAL,
            borderRadius: i === 0 ? "3px 0 0 3px" : i === source.length - 1 ? "0 3px 3px 0" : 0,
            minWidth: 2,
            opacity: opacities[i % opacities.length],
          }}
          title={t.name}
        />
      ))}
    </div>
  );
}

// ── Page component ─────────────────────────────────────────────

export default function TemplatesManagementPage({ params }: PageProps) {
  const { projectId } = use(params);
  const router = useRouter();
  const templatesQuery = useTemplates(projectId);
  const deleteTemplateMutation = useDeleteTemplate(projectId);
  const applyTemplateMutation = useApplyTemplate(projectId);

  const [mounted, setMounted] = useState(false);
  const [previewModal, setPreviewModal] = useState<ScheduleTemplate | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null);
  const [applyDialog, setApplyDialog] = useState<{ template: ScheduleTemplate } | null>(null);
  const [applyName, setApplyName] = useState("");
  const [applyDate, setApplyDate] = useState(todayIsoDate());

  useEffect(() => setMounted(true), []);

  const templates = mounted ? templatesQuery.data ?? [] : [];
  const showLoading = !mounted || templatesQuery.isLoading;

  // ── Show more / show less ────────────────────────────────────
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    setShowAll(false);
  }, [projectId]);
  const hasOverflow = templates.length > TEMPLATES_INITIAL_VISIBLE;
  const visibleTemplates =
    showAll || !hasOverflow
      ? templates
      : templates.slice(0, TEMPLATES_INITIAL_VISIBLE);
  const hiddenCount = templates.length - visibleTemplates.length;

  async function executeDelete() {
    if (!confirmDelete) return;
    await deleteTemplateMutation.mutateAsync(confirmDelete.id);
    setConfirmDelete(null);
    if (previewModal?.id === confirmDelete.id) setPreviewModal(null);
  }

  async function executeApply(e: React.FormEvent) {
    e.preventDefault();
    if (!applyDialog) return;
    const result = await applyTemplateMutation.mutateAsync({
      templateId: applyDialog.template.id,
      name: applyName.trim() || applyDialog.template.name,
      project_start_date: applyDate,
      timezone: "UTC",
    });
    setApplyDialog(null);
    router.push(`/schedule/${projectId}/${result.schedule.id}`);
  }

  return (
    <div className="scheduler-shell flex min-h-screen flex-col">

      {/* ── App header ── */}
      <header className="scheduler-header flex h-14 shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-3">
          <div className="scheduler-brand-icon flex h-8 w-8 items-center justify-center rounded-lg">
            <FolderKanban className="h-4 w-4 text-white" />
          </div>
          <span className="text-[13px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Structum Scheduling
          </span>
          <span
            className="mx-1 h-5 w-px"
            style={{ background: "var(--border-default)" }}
            aria-hidden
          />
          <ProjectSwitcher currentProjectId={projectId} />
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
        </div>
      </header>

      {/* ── Page body ── */}
      <main className="flex flex-1 flex-col px-4 py-6 sm:px-6 sm:py-8 max-w-6xl mx-auto w-full">

        {/* Back + heading */}
        <div className="mb-8">
          <Link
            href={`/schedule/${projectId}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold mb-5 transition-colors"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "var(--brand-teal)")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text-tertiary)")}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Schedules
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text-bright)" }}>
            Schedule Templates
          </h1>
          <p className="mt-1 text-sm" style={{ color: "var(--text-tertiary)" }} suppressHydrationWarning>
            {showLoading
              ? " "
              : templates.length > 0
              ? `${templates.length} template${templates.length === 1 ? "" : "s"} — preview any template, then create a schedule from it in seconds`
              : "No templates yet"}
          </p>
        </div>

        {/* ── Template grid ── */}
        {showLoading ? (
          <div
            className="flex items-center justify-center gap-3 rounded-xl min-h-[260px]"
            style={{ background: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
            suppressHydrationWarning
          >
            <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--brand-teal)" }} />
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>Loading templates…</span>
          </div>
        ) : templates.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center rounded-xl min-h-[320px] text-center px-6"
            style={{ background: "var(--bg-panel)", border: "1px dashed var(--border-default)" }}
          >
            <div
              className="flex h-12 w-12 items-center justify-center rounded-xl mb-4"
              style={{ background: "rgba(45,189,182,0.10)", border: "1px solid rgba(45,189,182,0.20)" }}
            >
              <FileText className="h-5 w-5" style={{ color: "var(--brand-teal)" }} />
            </div>
            <div className="text-base font-semibold mb-1" style={{ color: "var(--text-primary)" }}>
              No templates yet
            </div>
            <p className="text-sm mb-2 max-w-xs" style={{ color: "var(--text-tertiary)" }}>
              Open a schedule and use &ldquo;Save as Template&rdquo; from the toolbar to save your first reusable template.
            </p>
          </div>
        ) : (
          <>
            <div
              className="grid gap-4"
              style={{
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))",
              }}
            >
              {visibleTemplates.map((tpl) => (
                <TemplateCard
                  key={tpl.id}
                  template={tpl}
                  onPreview={() => setPreviewModal(tpl)}
                  onUse={() => {
                    setApplyName(tpl.name);
                    setApplyDate(todayIsoDate());
                    setApplyDialog({ template: tpl });
                  }}
                  onDelete={
                    !tpl.is_builtin
                      ? () => setConfirmDelete({ id: tpl.id, name: tpl.name })
                      : undefined
                  }
                  isDeleting={deleteTemplateMutation.isPending && confirmDelete?.id === tpl.id}
                />
              ))}
            </div>

            {/* FEATURE: Show more / Show less toggle. Mirrors the
                schedule-list page so both pages feel consistent. */}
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

      {/* ── Template Preview Modal ── */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(6px)" }}
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="relative w-full flex flex-col overflow-hidden"
            style={{
              maxWidth: 900,
              maxHeight: "90vh",
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              borderRadius: 16,
              boxShadow: "0 32px 64px -12px rgba(0,0,0,0.6)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Single teal accent line — brand color only */}
            <div className="h-[3px] w-full shrink-0" style={{ background: "var(--brand-teal)" }} />

            {/* Modal header */}
            <div
              className="flex shrink-0 items-start justify-between px-6 pt-5 pb-4"
              style={{ borderBottom: "1px solid var(--border-subtle)" }}
            >
              <div className="flex items-start gap-4 min-w-0">
                {/* Icon block — neutral, teal only */}
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                  style={{ background: "rgba(45,189,182,0.08)", border: "1px solid rgba(45,189,182,0.18)" }}
                >
                  <FileText className="h-5 w-5" style={{ color: "var(--brand-teal)" }} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className="text-[10px] font-semibold uppercase tracking-widest"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {previewModal.category}
                    </span>
                    {previewModal.is_builtin && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                        style={{ background: "var(--bg-input)", color: "var(--text-tertiary)", border: "1px solid var(--border-subtle)" }}
                      >
                        Built-in
                      </span>
                    )}
                  </div>
                  <div className="text-lg font-bold leading-tight" style={{ color: "var(--text-bright)" }}>
                    {previewModal.name}
                  </div>
                  {previewModal.description && (
                    <p className="mt-1 text-sm" style={{ color: "var(--text-tertiary)" }}>
                      {previewModal.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 ml-4 shrink-0">
                {/* Use button */}
                <button
                  type="button"
                  onClick={() => {
                    setPreviewModal(null);
                    setApplyName(previewModal.name);
                    setApplyDate(todayIsoDate());
                    setApplyDialog({ template: previewModal });
                  }}
                  className="flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-semibold transition-all"
                  style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "var(--brand-teal-hover)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
                >
                  <Play className="h-3.5 w-3.5" />
                  Use Template
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModal(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg transition-colors"
                  style={{ color: "var(--text-tertiary)", background: "var(--bg-input)", border: "1px solid var(--border-default)" }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = "var(--text-primary)")}
                  onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text-tertiary)")}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Stats bar */}
            <div
              className="flex shrink-0 items-center gap-0 px-6 py-3"
              style={{ borderBottom: "1px solid var(--border-subtle)", background: "var(--bg-sidebar)" }}
            >
              {[
                { label: "Tasks", value: String(previewModal.task_count) },
                { label: "Links", value: String(previewModal.dependency_count) },
                { label: "Est. Duration", value: estimateDuration(previewModal) },
              ].map((stat, i, arr) => (
                <div key={stat.label} className="flex items-center">
                  <div className="flex items-center gap-2 px-4">
                    <span className="text-xl font-bold tabular-nums" style={{ color: "var(--brand-teal)" }}>
                      {stat.value}
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                      {stat.label}
                    </span>
                  </div>
                  {i < arr.length - 1 && (
                    <div className="h-6 w-px" style={{ background: "var(--border-subtle)" }} />
                  )}
                </div>
              ))}
              {/* Phase timeline mini bar (right-aligned) */}
              <div className="flex-1 ml-4">
                <MiniGantt tasks={previewModal.tasks} />
              </div>
            </div>

            {/* Scrollable task table + Gantt */}
            <div className="flex-1 overflow-y-auto p-6">
              <div
                className="text-[11px] font-bold uppercase tracking-widest mb-3"
                style={{ color: "var(--text-tertiary)" }}
              >
                Schedule Preview
              </div>
              <TemplateSchedulePreview tasks={previewModal.tasks} fullHeight />
            </div>
          </div>
        </div>
      )}

      {/* ── Apply Template Dialog ── */}
      {applyDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setApplyDialog(null)}
        >
          <div
            className="w-full max-w-md rounded-xl overflow-hidden"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Teal accent */}
            <div className="h-[3px]" style={{ background: "var(--brand-teal)" }} />

            {/* Header */}
            <div
              className="flex items-start justify-between px-6 pt-5 pb-4"
              style={{ borderBottom: "1px solid var(--border-subtle)" }}
            >
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                  Create from Template
                </div>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="text-[10px] uppercase tracking-widest font-semibold" style={{ color: "var(--text-tertiary)" }}>
                    {applyDialog.template.category}
                  </span>
                  <span style={{ color: "var(--border-strong)" }}>·</span>
                  <span className="text-xs truncate max-w-[220px]" style={{ color: "var(--text-secondary)" }}>
                    {applyDialog.template.name}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setApplyDialog(null)}
                className="rounded p-1 mt-0.5 transition-colors"
                style={{ color: "var(--text-tertiary)" }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "var(--text-primary)")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text-tertiary)")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={executeApply} className="p-6 flex flex-col gap-4">
              {/* Schedule name */}
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                  Schedule Name
                </span>
                <input
                  autoFocus
                  value={applyName}
                  onChange={(e) => setApplyName(e.target.value)}
                  placeholder={applyDialog.template.name}
                  className="h-9 rounded-lg px-3 text-sm outline-none transition-all"
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-teal)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                />
              </label>

              {/* Project start date */}
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                  Project Start Date
                </span>
                <input
                  type="date"
                  value={applyDate}
                  onChange={(e) => setApplyDate(e.target.value)}
                  required
                  className="h-9 rounded-lg px-3 text-sm outline-none transition-all"
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "var(--brand-teal)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                />
              </label>

              {/* Info pill */}
              <div
                className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs"
                style={{
                  background: "rgba(45,189,182,0.07)",
                  border: "1px solid rgba(45,189,182,0.18)",
                  color: "var(--text-tertiary)",
                }}
              >
                <CalendarDays className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--brand-teal)" }} />
                <span>
                  Creates <strong style={{ color: "var(--text-primary)" }}>{applyDialog.template.task_count}</strong> tasks and{" "}
                  <strong style={{ color: "var(--text-primary)" }}>{applyDialog.template.dependency_count}</strong> dependencies.
                  Scheduling runs automatically.
                </span>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 mt-1">
                <button
                  type="button"
                  onClick={() => setApplyDialog(null)}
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
                  type="submit"
                  disabled={applyTemplateMutation.isPending}
                  className="h-9 px-5 rounded-lg text-sm font-semibold flex items-center gap-2 transition-all disabled:opacity-50"
                  style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
                  onMouseEnter={(e) => { if (!e.currentTarget.disabled) e.currentTarget.style.background = "var(--brand-teal-hover)"; }}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
                >
                  {applyTemplateMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {applyTemplateMutation.isPending ? "Creating…" : "Create Schedule"}
                </button>
              </div>
            </form>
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
                  Delete template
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
              ? Schedules created from this template will not be affected.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 px-4 rounded-lg text-sm font-medium"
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
                disabled={deleteTemplateMutation.isPending}
                className="h-9 px-4 rounded-lg text-sm font-semibold disabled:opacity-50"
                style={{ background: "var(--color-error)", color: "#fff" }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.9")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
              >
                {deleteTemplateMutation.isPending ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Template card ──────────────────────────────────────────────

function TemplateCard({
  template,
  onPreview,
  onUse,
  onDelete,
  isDeleting,
}: {
  template: ScheduleTemplate;
  onPreview: () => void;
  onUse: () => void;
  onDelete?: () => void;
  isDeleting: boolean;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <article
      className="relative flex flex-col rounded-lg overflow-hidden transition-all duration-150"
      style={{
        background: hovered ? "var(--bg-panel)" : "var(--bg-sidebar)",
        border: `1px solid ${hovered ? "var(--border-strong)" : "var(--border-default)"}`,
        boxShadow: hovered ? "0 2px 16px rgba(0,0,0,0.20)" : "none",
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Left teal accent bar — single brand color for all templates */}
      <div
        className="absolute left-0 top-0 bottom-0"
        style={{ width: 3, background: "var(--brand-teal)", opacity: hovered ? 1 : 0.5, transition: "opacity 0.15s" }}
      />

      {/* Card body */}
      <div className="flex flex-col flex-1 pl-5 pr-4 py-4">
        {/* Header: category label + name + stats */}
        <div className="flex items-start justify-between gap-3 mb-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-widest mb-1" style={{ color: "var(--text-tertiary)" }}>
              {template.category}
            </div>
            <div className="text-[14px] font-bold leading-snug truncate" style={{ color: "var(--text-bright)" }}>
              {template.name}
            </div>
          </div>
          {/* Stats — compact, neutral */}
          <div className="flex items-center gap-3 shrink-0 mt-0.5 text-[11px]" style={{ color: "var(--text-tertiary)" }}>
            <span className="tabular-nums">
              <span className="font-semibold" style={{ color: "var(--text-primary)" }}>{template.task_count}</span> tasks
            </span>
            <span
              className="font-semibold tabular-nums px-2 py-0.5 rounded"
              style={{ background: "var(--bg-input)", color: "var(--text-primary)", border: "1px solid var(--border-subtle)" }}
            >
              {estimateDuration(template)}
            </span>
          </div>
        </div>

        {/* Description */}
        {template.description && (
          <p
            className="text-xs mb-3 leading-relaxed"
            style={{ color: "var(--text-tertiary)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } as React.CSSProperties}
          >
            {template.description}
          </p>
        )}

        {/* Mini phase Gantt */}
        <div className="mb-4">
          <MiniGantt tasks={template.tasks} />
        </div>

        {/* Action row */}
        <div className="flex items-center gap-2 mt-auto" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={onPreview}
            className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold transition-all flex-1 justify-center"
            style={{
              background: "var(--bg-input)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-default)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "var(--border-strong)";
              e.currentTarget.style.background = "var(--bg-panel)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "var(--border-default)";
              e.currentTarget.style.background = "var(--bg-input)";
            }}
          >
            <Eye className="h-3.5 w-3.5" />
            Preview
          </button>
          <button
            type="button"
            onClick={onUse}
            className="flex items-center gap-1.5 h-8 px-4 rounded-lg text-xs font-semibold transition-all flex-1 justify-center"
            style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "var(--brand-teal-hover)")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
          >
            <Play className="h-3 w-3" />
            Use
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={isDeleting}
              className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-50 shrink-0"
              style={{ color: "var(--text-tertiary)", background: "transparent", border: "1px solid var(--border-default)" }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = "var(--color-error)";
                e.currentTarget.style.borderColor = "rgba(245,101,101,0.40)";
                e.currentTarget.style.background = "rgba(245,101,101,0.08)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "var(--text-tertiary)";
                e.currentTarget.style.borderColor = "var(--border-default)";
                e.currentTarget.style.background = "transparent";
              }}
              title="Delete template"
            >
              {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

// ── Template Schedule Preview ───────────────────────────────────
// Split view: task table (left) + mini Gantt bars (right),
// mimicking the real scheduler layout for an authentic preview.

// Monochrome teal palette for Gantt preview — professional, no rainbow.
const GANTT_COLORS = [
  "#2DBDB6", // teal 100%
  "#238F89", // teal 80%
  "#1A6460", // teal 60%
  "#3DD6CF", // teal light
  "#2DBDB6", // repeat with slight variation via opacity below
  "#238F89",
  "#1A6460",
  "#3DD6CF",
];

function TemplateSchedulePreview({
  tasks,
  fullHeight = false,
}: {
  tasks: TemplateBlueprintTask[];
  fullHeight?: boolean;
}) {
  const sorted = [...tasks].sort((a, b) => a.sort_order - b.sort_order);
  if (sorted.length === 0) {
    return (
      <div
        className="text-xs py-4 text-center rounded-lg"
        style={{ color: "var(--text-tertiary)", background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
      >
        No tasks in this template
      </div>
    );
  }

  // Build cumulative offset for each task (simulated sequential scheduling)
  // Parent tasks span from first child to last child
  const ROW_H = 22;
  const totalDur = sorted.reduce((s, t) => s + (t.is_milestone ? 0 : t.duration_minutes), 0) || 1;

  // Assign a sequential "start" to each leaf task
  let cursor = 0;
  const startMap = new Map<string, number>();
  const endMap = new Map<string, number>();
  for (const t of sorted) {
    if (t.outline_level > 0 || t.is_milestone) {
      // Leaf or milestone
      startMap.set(t.ref_id, cursor);
      endMap.set(t.ref_id, cursor + t.duration_minutes);
      if (!t.is_milestone) cursor += t.duration_minutes;
    }
  }
  // For parent/summary tasks: span from first child to last child
  for (const t of sorted) {
    if (t.outline_level === 0 && !t.is_milestone) {
      const children = sorted.filter((c) => c.parent_ref_id === t.ref_id);
      if (children.length > 0) {
        const childStarts = children.map((c) => startMap.get(c.ref_id) ?? 0);
        const childEnds = children.map((c) => endMap.get(c.ref_id) ?? 0);
        startMap.set(t.ref_id, Math.min(...childStarts));
        endMap.set(t.ref_id, Math.max(...childEnds));
      } else {
        startMap.set(t.ref_id, cursor);
        endMap.set(t.ref_id, cursor + t.duration_minutes);
        cursor += t.duration_minutes;
      }
    }
  }

  const maxEnd = Math.max(...Array.from(endMap.values()), 1);
  // Phase index for coloring
  let phaseIdx = -1;
  const phaseColorMap = new Map<string, string>();

  return (
    <div
      className="rounded-lg overflow-hidden"
      style={{ border: "1px solid var(--border-subtle)" }}
    >
      {/* Header row */}
      <div
        className="flex"
        style={{
          height: 24,
          background: "var(--bg-panel)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div
          className="shrink-0 flex items-center px-2 text-[9px] font-bold uppercase tracking-wider"
          style={{ width: 24, color: "var(--text-tertiary)", borderRight: "1px solid var(--border-subtle)" }}
        >
          #
        </div>
        <div
          className="flex-1 flex items-center px-2 text-[9px] font-bold uppercase tracking-wider"
          style={{ color: "var(--text-tertiary)", borderRight: "1px solid var(--border-subtle)", minWidth: 100 }}
        >
          Task Name
        </div>
        <div
          className="shrink-0 flex items-center justify-center text-[9px] font-bold uppercase tracking-wider"
          style={{ width: 36, color: "var(--text-tertiary)", borderRight: "1px solid var(--border-subtle)" }}
        >
          Dur
        </div>
        <div
          className="flex-1 flex items-center px-2 text-[9px] font-bold uppercase tracking-wider"
          style={{ color: "var(--text-tertiary)", minWidth: 80 }}
        >
          Gantt
        </div>
      </div>

      {/* Task rows */}
      <div
        className="overflow-auto"
        style={{ maxHeight: fullHeight ? "none" : 280, background: "var(--bg-sidebar)" }}
      >
        {sorted.map((task, idx) => {
          const isPhase = task.outline_level === 0 && !task.is_milestone;
          if (isPhase) {
            phaseIdx++;
            phaseColorMap.set(task.ref_id, GANTT_COLORS[phaseIdx % GANTT_COLORS.length]);
          }
          // Inherit parent phase color
          const barColor = isPhase
            ? phaseColorMap.get(task.ref_id)!
            : phaseColorMap.get(task.parent_ref_id ?? "") ?? GANTT_COLORS[0];

          const start = startMap.get(task.ref_id) ?? 0;
          const end = endMap.get(task.ref_id) ?? 0;
          const leftPct = (start / maxEnd) * 100;
          const widthPct = Math.max(((end - start) / maxEnd) * 100, 0.5);

          return (
            <div
              key={task.ref_id}
              className="flex"
              style={{
                height: ROW_H,
                borderBottom: "1px solid var(--border-subtle)",
                background: isPhase ? "rgba(255,255,255,0.02)" : "transparent",
              }}
            >
              {/* Row number */}
              <div
                className="shrink-0 flex items-center justify-center text-[10px] tabular-nums"
                style={{ width: 24, color: "var(--text-tertiary)", borderRight: "1px solid var(--border-subtle)" }}
              >
                {idx + 1}
              </div>

              {/* Task name */}
              <div
                className="flex-1 flex items-center gap-1 px-1 overflow-hidden"
                style={{
                  paddingLeft: `${task.outline_level * 12 + 6}px`,
                  borderRight: "1px solid var(--border-subtle)",
                  minWidth: 100,
                }}
              >
                {task.is_milestone ? (
                  <span style={{ color: "#ECC94B", fontSize: 8 }}>◆</span>
                ) : isPhase ? (
                  <span style={{ color: barColor, fontSize: 8 }}>▾</span>
                ) : (
                  <span style={{ color: "var(--text-tertiary)", fontSize: 8 }}>●</span>
                )}
                <span
                  className="truncate text-[10px]"
                  style={{
                    color: isPhase ? "var(--text-primary)" : "var(--text-secondary)",
                    fontWeight: isPhase ? 600 : 400,
                  }}
                >
                  {task.name}
                </span>
              </div>

              {/* Duration */}
              <div
                className="shrink-0 flex items-center justify-center text-[10px] tabular-nums"
                style={{ width: 36, color: "var(--text-tertiary)", borderRight: "1px solid var(--border-subtle)" }}
              >
                {task.is_milestone ? "0" : fmtDays(task.duration_minutes)}
              </div>

              {/* Mini Gantt bar */}
              <div
                className="flex-1 relative"
                style={{ minWidth: 80 }}
              >
                {task.is_milestone ? (
                  <div
                    className="absolute top-1/2 -translate-y-1/2"
                    style={{
                      left: `${leftPct}%`,
                      width: 8,
                      height: 8,
                      background: "#ECC94B",
                      transform: `translateY(-50%) rotate(45deg)`,
                      marginLeft: -4,
                    }}
                  />
                ) : isPhase ? (
                  /* Summary bar — thin with end caps */
                  <div
                    className="absolute top-1/2"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      height: 6,
                      marginTop: -3,
                      background: barColor,
                      opacity: 0.7,
                      borderRadius: 1,
                    }}
                  >
                    {/* Left cap */}
                    <div
                      className="absolute -bottom-[3px] left-0"
                      style={{ width: 4, height: 3, background: barColor, borderRadius: "0 0 0 2px" }}
                    />
                    {/* Right cap */}
                    <div
                      className="absolute -bottom-[3px] right-0"
                      style={{ width: 4, height: 3, background: barColor, borderRadius: "0 0 2px 0" }}
                    />
                  </div>
                ) : (
                  /* Leaf task bar */
                  <div
                    className="absolute top-1/2"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      height: 10,
                      marginTop: -5,
                      background: barColor,
                      borderRadius: 2,
                      opacity: 0.85,
                      minWidth: 3,
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
