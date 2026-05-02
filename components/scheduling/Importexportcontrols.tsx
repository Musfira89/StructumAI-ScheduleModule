"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  GitFork,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import { useTaskStore } from "@/lib/stores/task-store";
import type { ColumnDef } from "./grid/columns";

/* ─── Types ─────────────────────────────────────────────────────────────── */
type ImportStatus = "queued" | "processing" | "completed" | "failed";

interface ApiEnvelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

interface ImportJob {
  id: string;
  status: ImportStatus;
  progress: number;
  filename: string;
  preview_rows: Record<string, string>[];
  detected_fields: string[];
  mapping: Record<string, string>;
  result: Record<string, unknown>;
  warnings: string[];
  errors: string[];
}

interface ImportPreview {
  job: ImportJob;
  fields: string[];
  rows: Record<string, string>[];
  mapping: Record<string, string>;
  warnings: string[];
  errors: string[];
}

interface ExportResult {
  download_url: string;
  rows: number;
  columns: number;
  format: string;
}

interface Props {
  projectId: string;
  scheduleId: string;
  visibleColumns: ColumnDef[];
  visibleTaskUids: string[];
  /** The single, currently-active row (used for "Selected task" scope). */
  selectedTaskUid?: string | null;
  /** All checkbox-checked rows (used for "Checked tasks" scope). */
  checkedTaskUids?: string[];
  /** Whether the user has the Critical Path toggle on. The PDF only
   * paints critical bars red when this is true — matching the screen. */
  showCriticalPath?: boolean;
  hoursPerDay: number;
}

/* ─── Field map ─────────────────────────────────────────────────────────── */
const IMPORT_FIELDS = [
  ["display_id", "ID"],
  ["wbs", "WBS"],
  ["outline_level", "Outline Level"],
  ["name", "Task Name"],
  ["duration", "Duration"],
  ["start", "Start"],
  ["finish", "Finish"],
  ["predecessors", "Predecessors"],
  ["is_milestone", "Milestone"],
  ["deadline", "Deadline"],
  ["percent_complete", "% Complete"],
  ["actual_start", "Actual Start"],
  ["actual_finish", "Actual Finish"],
  ["remaining_duration", "Remaining Duration"],
  ["area", "Area"],
  ["trade", "Trade"],
  ["zone", "Zone"],
  ["building", "Building"],
  ["level_floor", "Level / Floor"],
  ["work_package", "Work Package"],
  ["responsible_company", "Responsible Company"],
  ["is_long_lead", "Long Lead"],
  ["is_permit_inspection", "Permit / Inspection"],
  ["weekend_work_override", "Weekend Work"],
] as const;

/* ─── Step config ────────────────────────────────────────────────────────── */
const STEPS = ["File", "Map", "Validate", "Done"] as const;
type Step = (typeof STEPS)[number];

/* ═══════════════════════════════════════════════════════════════════════════
   Main component
═══════════════════════════════════════════════════════════════════════════ */
export function ImportExportControls({
  projectId,
  scheduleId,
  visibleColumns,
  visibleTaskUids,
  selectedTaskUid,
  checkedTaskUids = [],
  showCriticalPath = false,
  hoursPerDay,
}: Props) {
  const qc = useQueryClient();
  const [wizardOpen, setWizardOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [exportFormat, setExportFormat] = useState<
    "csv" | "xlsx" | "json" | "pdf"
  >("xlsx");
  const [exportScope, setExportScope] = useState<
    "visible" | "selected" | "checked"
  >("visible");
  const [exporting, setExporting] = useState(false);
  const [lastExportUrl, setLastExportUrl] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  // We pull tasks from the store rather than threading them through
  // props because the export control sits inside a deeply-nested
  // toolbar — the store is the source of truth for the current
  // schedule's hierarchy and is already populated by useTasks.
  const tasks = useTaskStore((s) => s.tasks);

  // ── Selected-parent confirmation ──
  // When the user picks "Selected task" scope on a row that has
  // children, we open this dialog to ask whether the export should
  // include the descendants. `pendingChildrenExport` doubles as a
  // flag (truthy → dialog open) and a snapshot (the parent name and
  // computed UID lists for the two choices).
  const [pendingChildrenExport, setPendingChildrenExport] =
    useState<{ parentName: string; selfOnly: string[]; withChildren: string[] } | null>(null);

  /** Collect the task and every descendant in a stable order. */
  function collectTaskAndDescendants(rootUid: string): string[] {
    const acc: string[] = [];
    const visit = (uid: string) => {
      acc.push(uid);
      for (const child of tasks) {
        if (child.parent_id === uid && !child.archived_at) {
          visit(child.task_uid);
        }
      }
    };
    visit(rootUid);
    return acc;
  }

  const importStep: Step = preview
    ? preview.errors.length > 0
      ? "Validate"
      : preview.job.status === "completed"
      ? "Done"
      : "Map"
    : "File";

  const visibleColumnFields = useMemo(
    () => visibleColumns.map((c) => c.field),
    [visibleColumns]
  );
  const mappingReady = Boolean(mapping.name);

  /* close export menu on outside click */
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!exportMenuRef.current?.contains(e.target as Node)) setExportMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [exportMenuOpen]);

  /* ── API: upload preview ── */
  async function uploadPreview(nextFile: File) {
    setFile(nextFile);
    setPreview(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", nextFile);
      const res = await api.post<ApiEnvelope<ImportPreview>>(
        `/projects/${projectId}/schedules/${scheduleId}/import`,
        form,
        { headers: { "Content-Type": "multipart/form-data" }, timeout: 120000 }
      );
      setPreview(res.data.data);
      setMapping(res.data.data.mapping ?? {});
      if (res.data.data.errors.length > 0) toast.error("Validation found blocking issues.");
      else toast.success("Preview ready.");
    } catch (err) {
      toast.error((err as any)?.response?.data?.message ?? "Failed to preview import.");
    } finally {
      setBusy(false);
    }
  }

  /* ── API: confirm import ── */
  async function confirmImport() {
    if (!preview) return;
    setBusy(true);
    try {
      const res = await api.post<ApiEnvelope<ImportJob>>(
        `/projects/${projectId}/schedules/${scheduleId}/import`,
        { job_id: preview.job.id, mapping, hours_per_day: hoursPerDay },
        { timeout: 180000 }
      );
      const finalJob = await pollImportStatus(res.data.data.id);
      if (finalJob.status === "completed") {
        toast.success(`Imported ${finalJob.result.created_tasks ?? 0} tasks.`);
        qc.invalidateQueries({ queryKey: ["tasks", projectId, scheduleId] });
        qc.invalidateQueries({ queryKey: ["dependencies", projectId, scheduleId] });
        setWizardOpen(false);
        resetWizard();
      } else {
        setPreview((p) => (p ? { ...p, job: finalJob, errors: finalJob.errors } : p));
        toast.error("Import failed. Review the warning report.");
      }
    } catch (err) {
      toast.error((err as any)?.response?.data?.message ?? "Failed to import file.");
    } finally {
      setBusy(false);
    }
  }

  async function pollImportStatus(jobId: string): Promise<ImportJob> {
    for (let i = 0; i < 20; i++) {
      const res = await api.get<ApiEnvelope<ImportJob>>(
        `/projects/${projectId}/schedules/${scheduleId}/import/status/${jobId}`
      );
      const job = res.data.data;
      if (job.status === "completed" || job.status === "failed") return job;
      await new Promise((r) => setTimeout(r, 800));
    }
    const res = await api.get<ApiEnvelope<ImportJob>>(
      `/projects/${projectId}/schedules/${scheduleId}/import/status/${jobId}`
    );
    return res.data.data;
  }

  /* ── API: export ──
     • PDF is streamed as binary and saved straight to the user's PC —
       no S3 hop, no presigned URL.
     • Other formats use the existing upload-and-return-URL flow because
       they're commonly re-shared. */
  async function performExport(taskUids: string[]) {
    setExporting(true);
    setLastExportUrl(null);
    setExportMenuOpen(false);
    toast.loading(
      exportFormat === "pdf"
        ? "Generating PDF… this can take a few seconds for large schedules."
        : "Preparing your export…",
      { id: "export-loading", duration: Infinity }
    );
    try {
      if (exportFormat === "pdf") {
        const res = await api.post<Blob>(
          `/projects/${projectId}/schedules/${scheduleId}/export`,
          {
            format: "pdf",
            columns: visibleColumnFields,
            task_uids: taskUids,
            hours_per_day: hoursPerDay,
            // Tell the server whether the user has the on-screen
            // Critical Path overlay turned on. If not, the PDF should
            // colour every bar teal — even bars that are technically
            // critical — so the report mirrors what the user sees.
            show_critical_path: showCriticalPath,
            // Mirror the active theme so the PDF matches what the user
            // sees on screen — white background when light mode is on.
            light_mode:
              typeof window !== "undefined" &&
              localStorage.getItem("scheduler-theme") === "light",
          },
          { timeout: 180000, responseType: "blob" }
        );
        // Pull the filename out of the response if the server set one,
        // otherwise fall back to a sensible default.
        const disposition = (res.headers as any)?.["content-disposition"] as
          | string
          | undefined;
        const filenameMatch =
          disposition && /filename="?([^"]+)"?/i.exec(disposition);
        const filename = filenameMatch?.[1] ?? "schedule-report.pdf";

        const blob = new Blob([res.data], { type: "application/pdf" });
        const objectUrl = URL.createObjectURL(blob);
        try {
          openDownload(objectUrl, filename);
        } finally {
          // Revoke after a tick so the browser has a chance to start
          // the download before we drop the URL.
          setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        }
        toast.dismiss("export-loading");
        toast.success("PDF downloaded.");
      } else {
        const res = await api.post<ApiEnvelope<ExportResult>>(
          `/projects/${projectId}/schedules/${scheduleId}/export`,
          {
            format: exportFormat,
            columns: visibleColumnFields,
            task_uids: taskUids,
            hours_per_day: hoursPerDay,
          },
          { timeout: 180000 }
        );
        const url = res.data.data.download_url;
        setLastExportUrl(url);
        openDownload(url, `schedule-report.${exportFormat}`);
        toast.dismiss("export-loading");
        toast.success(`${res.data.data.rows} rows exported.`, {
          action: {
            label: "Download",
            onClick: () => openDownload(url, `schedule-report.${exportFormat}`),
          },
        });
      }
    } catch (err) {
      toast.dismiss("export-loading");
      toast.error((err as any)?.response?.data?.message ?? "Failed to export.");
    } finally {
      setExporting(false);
    }
  }

  async function runExport() {
    // "Checked" scope — explicit user multi-select via checkboxes wins.
    if (exportScope === "checked" && checkedTaskUids.length > 0) {
      return performExport(checkedTaskUids);
    }

    // "Selected task" scope on a parent row → ask whether to include
    // children. Matches the way most schedule tools handle parent
    // exports — intent isn't obvious from the click alone.
    if (exportScope === "selected" && selectedTaskUid) {
      const parent = tasks.find((t) => t.task_uid === selectedTaskUid);
      const withChildren = collectTaskAndDescendants(selectedTaskUid);
      if (parent && withChildren.length > 1) {
        setExportMenuOpen(false);
        setPendingChildrenExport({
          parentName: parent.name,
          selfOnly: [selectedTaskUid],
          withChildren,
        });
        return;
      }
      return performExport([selectedTaskUid]);
    }

    return performExport(visibleTaskUids);
  }

  function resetWizard() {
    setFile(null);
    setPreview(null);
    setMapping({});
    setBusy(false);
    setIsDragging(false);
  }

  /* ── Drag-and-drop handlers ── */
  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(true);
  }
  function onDragLeave() {
    setIsDragging(false);
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) uploadPreview(dropped);
  }

  /* ────────────────────────────────────────────────────────────────────────
     RENDER
  ──────────────────────────────────────────────────────────────────────── */
  return (
    <div className="flex items-center gap-1.5">

      {/* ── Children-confirm dialog ──
          Appears when the user picks "Selected task" scope on a parent
          row. Two clear choices: just this row, or this row + every
          descendant. */}
      {pendingChildrenExport && (
        <div
          className="fixed inset-0 z-[10001] flex items-center justify-center p-4"
          style={{ background: "rgba(10, 14, 18, 0.78)", backdropFilter: "blur(4px)" }}
          onClick={() => setPendingChildrenExport(null)}
        >
          <div
            className="w-full max-w-md rounded-xl p-6"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 24px 64px rgba(0,0,0,0.55)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3 mb-4">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg flex-shrink-0"
                style={{
                  background: "rgba(45,189,182,0.12)",
                  border: "1px solid rgba(45,189,182,0.20)",
                }}
              >
                <GitFork className="h-5 w-5" style={{ color: "var(--brand-teal)" }} />
              </div>
              <div className="min-w-0">
                <div
                  className="text-sm font-semibold"
                  style={{ color: "var(--text-bright)" }}
                >
                  Include child tasks?
                </div>
                <div
                  className="text-xs mt-0.5 truncate"
                  style={{ color: "var(--text-tertiary)" }}
                  title={pendingChildrenExport.parentName}
                >
                  &ldquo;{pendingChildrenExport.parentName}&rdquo; has{" "}
                  {pendingChildrenExport.withChildren.length - 1} child
                  {pendingChildrenExport.withChildren.length - 1 === 1 ? "" : "ren"}
                </div>
              </div>
            </div>
            <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
              You selected a parent task. Export only this row, or include
              every task underneath it as well?
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
              <button
                type="button"
                onClick={() => setPendingChildrenExport(null)}
                className="h-9 px-4 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: "transparent",
                  color: "var(--text-tertiary)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const uids = pendingChildrenExport.selfOnly;
                  setPendingChildrenExport(null);
                  performExport(uids);
                }}
                className="h-9 px-4 rounded-lg text-sm font-medium transition-colors"
                style={{
                  background: "var(--bg-input)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-default)",
                }}
              >
                Just this task
              </button>
              <button
                type="button"
                onClick={() => {
                  const uids = pendingChildrenExport.withChildren;
                  setPendingChildrenExport(null);
                  performExport(uids);
                }}
                className="h-9 px-4 rounded-lg text-sm font-semibold transition-all"
                style={{
                  background: "var(--brand-teal)",
                  color: "#0A1A1A",
                }}
              >
                Include children
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Import button ── */}
      <button
        type="button"
        onClick={() => setWizardOpen(true)}
        className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
        title="Import CSV, Excel, or JSON"
      >
        <Upload className="h-3.5 w-3.5" />
        Import
      </button>

      {/* ── Export dropdown ── */}
      <div ref={exportMenuRef} className="relative">
        <button
          type="button"
          onClick={() => setExportMenuOpen((v) => !v)}
          disabled={exporting}
          className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
          title="Export current view"
        >
          {exporting
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
            : <Download className="h-3.5 w-3.5" />
          }
          Export
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>

        {exportMenuOpen && (
          <div
            className="scheduler-popover fixed z-[9999] w-60"
            style={{
              top: (exportMenuRef.current?.getBoundingClientRect().bottom ?? 0) + 6,
              right: window.innerWidth - (exportMenuRef.current?.getBoundingClientRect().right ?? 0),
            }}
          >
            <div className="scheduler-menu-section">
              <div className="scheduler-menu-label">Format</div>
              <div className="flex flex-wrap gap-1.5">
                {(["xlsx", "csv", "json", "pdf"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setExportFormat(fmt)}
                    className={`scheduler-menu-chip ${exportFormat === fmt ? "is-active" : ""}`}
                  >
                    {fmt === "xlsx"
                      ? "Excel"
                      : fmt === "pdf"
                      ? "PDF"
                      : fmt.toUpperCase()}
                  </button>
                ))}
              </div>
              {exportFormat === "pdf" && (
                <p
                  className="mt-2 text-[11px] leading-snug"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  Vector PDF with task list and Gantt chart side-by-side,
                  paginated for large schedules. Text stays selectable.
                </p>
              )}
            </div>

            <div className="scheduler-menu-section">
              <div className="scheduler-menu-label">Scope</div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setExportScope("visible")}
                  className={`scheduler-menu-chip ${exportScope === "visible" ? "is-active" : ""}`}
                >
                  Current view
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope("selected")}
                  disabled={!selectedTaskUid}
                  className={`scheduler-menu-chip ${exportScope === "selected" ? "is-active" : ""}`}
                >
                  Selected task
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope("checked")}
                  disabled={checkedTaskUids.length === 0}
                  className={`scheduler-menu-chip ${exportScope === "checked" ? "is-active" : ""}`}
                  title={
                    checkedTaskUids.length === 0
                      ? "Tick the checkbox on rows to enable this"
                      : `Export the ${checkedTaskUids.length} checked task${
                          checkedTaskUids.length === 1 ? "" : "s"
                        }`
                  }
                >
                  Checked
                  {checkedTaskUids.length > 0
                    ? ` (${checkedTaskUids.length})`
                    : ""}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={runExport}
              disabled={exporting}
              className="scheduler-menu-action"
            >
              {exporting
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <Download className="h-3.5 w-3.5" />
              }
              Export {exportFormat === "xlsx"
                ? "Excel"
                : exportFormat.toUpperCase()}
            </button>

            {lastExportUrl && (
              <a
                href={lastExportUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="scheduler-menu-link"
              >
                Open last export
              </a>
            )}
          </div>
        )}
      </div>

      {/* ════════════════════════════════════════════════════════════════════
          IMPORT WIZARD DIALOG
      ════════════════════════════════════════════════════════════════════ */}
      {wizardOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(10, 14, 18, 0.85)", backdropFilter: "blur(4px)" }}
        >
          <div
            className="flex w-full max-w-4xl flex-col overflow-hidden rounded-2xl"
            style={{
              background: "var(--bg-panel)",
              border: "1px solid var(--border-default)",
              boxShadow: "0 24px 64px rgba(0,0,0,0.60)",
              maxHeight: "88vh",
            }}
          >
            {/* ── Dialog header ── */}
            <div
              className="flex items-start justify-between px-6 pt-5 pb-4"
              style={{ borderBottom: "1px solid var(--border-subtle)" }}
            >
              <div className="flex items-center gap-3">
                <div
                  className="flex h-9 w-9 items-center justify-center rounded-xl flex-shrink-0"
                  style={{
                    background: "rgba(45,189,182,0.12)",
                    border: "1px solid rgba(45,189,182,0.22)",
                  }}
                >
                  <FileSpreadsheet className="h-4 w-4" style={{ color: "var(--brand-teal)" }} />
                </div>
                <div>
                  <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                    Import Schedule
                  </div>
                  <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                    Upload, map fields, validate, then commit
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => { setWizardOpen(false); resetWizard(); }}
                className="rounded-lg p-1.5 transition-colors"
                style={{ color: "var(--text-tertiary)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--text-tertiary)";
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* ── Step indicator ── */}
            <div
              className="flex items-center gap-0 px-6 py-3"
              style={{ borderBottom: "1px solid var(--border-subtle)", background: "var(--bg-sidebar)" }}
            >
              {STEPS.map((step, idx) => {
                const stepIndex = STEPS.indexOf(importStep);
                const isDone = idx < stepIndex;
                const isActive = step === importStep;

                return (
                  <div key={step} className="flex items-center">
                    <div className="flex items-center gap-2">
                      <div
                        className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold flex-shrink-0"
                        style={{
                          background: isDone
                            ? "var(--brand-teal)"
                            : isActive
                            ? "rgba(45,189,182,0.18)"
                            : "var(--bg-input)",
                          border: `1px solid ${
                            isDone || isActive
                              ? "var(--brand-teal)"
                              : "var(--border-default)"
                          }`,
                          color: isDone
                            ? "#0A1A1A"
                            : isActive
                            ? "var(--brand-teal)"
                            : "var(--text-tertiary)",
                        }}
                      >
                        {isDone ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                      </div>
                      <span
                        className="text-xs font-medium"
                        style={{
                          color: isActive
                            ? "var(--text-primary)"
                            : isDone
                            ? "var(--brand-teal)"
                            : "var(--text-tertiary)",
                        }}
                      >
                        {step}
                      </span>
                    </div>
                    {idx < STEPS.length - 1 && (
                      <div
                        className="mx-3 h-px w-10"
                        style={{
                          background: idx < stepIndex ? "var(--brand-teal)" : "var(--border-subtle)",
                          opacity: idx < stepIndex ? 0.6 : 1,
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* ── Dialog body ── */}
            <div className="min-h-0 flex-1 overflow-auto p-6">

              {/* Step 1: File drop */}
              {!preview && (
                <div
                  onDragOver={onDragOver}
                  onDragLeave={onDragLeave}
                  onDrop={onDrop}
                  className="flex min-h-[260px] flex-col items-center justify-center rounded-xl text-center transition-all"
                  style={{
                    background: isDragging
                      ? "rgba(45,189,182,0.08)"
                      : "var(--bg-editor)",
                    border: `2px dashed ${isDragging ? "var(--brand-teal)" : "var(--border-default)"}`,
                    padding: "2rem",
                  }}
                >
                  {busy ? (
                    <div className="flex flex-col items-center gap-3">
                      <div
                        className="flex h-12 w-12 items-center justify-center rounded-full"
                        style={{ background: "rgba(45,189,182,0.10)", border: "1px solid rgba(45,189,182,0.20)" }}
                      >
                        <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--brand-teal)" }} />
                      </div>
                      <div className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
                        Reading file preview…
                      </div>
                    </div>
                  ) : (
                    <>
                      <div
                        className="flex h-12 w-12 items-center justify-center rounded-xl mb-4"
                        style={{
                          background: isDragging ? "rgba(45,189,182,0.15)" : "var(--bg-panel)",
                          border: "1px solid var(--border-default)",
                        }}
                      >
                        <Upload
                          className="h-5 w-5"
                          style={{ color: isDragging ? "var(--brand-teal)" : "var(--text-tertiary)" }}
                        />
                      </div>

                      <div className="text-sm font-semibold mb-1" style={{ color: "var(--text-bright)" }}>
                        {isDragging ? "Drop to upload" : "Drop your file here"}
                      </div>
                      <div className="text-xs mb-5" style={{ color: "var(--text-tertiary)" }}>
                        CSV, Excel (.xlsx), or JSON — hierarchy, WBS, predecessors, dates, progress supported
                      </div>

                      <label
                        className="inline-flex items-center gap-2 rounded-lg px-4 h-9 text-sm font-semibold cursor-pointer transition-all"
                        style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
                        onMouseEnter={(e) => (e.currentTarget.style.background = "var(--brand-teal-hover)")}
                        onMouseLeave={(e) => (e.currentTarget.style.background = "var(--brand-teal)")}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Select File
                        <input
                          type="file"
                          accept=".csv,.xlsx,.json,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) uploadPreview(f);
                          }}
                        />
                      </label>
                    </>
                  )}
                </div>
              )}

              {/* Steps 2–3: Mapping + preview table */}
              {preview && (
                <div className="grid gap-5 lg:grid-cols-[300px_1fr]">

                  {/* Left: file info + field mapping */}
                  <div className="flex flex-col gap-4">

                    {/* File info chip */}
                    <div
                      className="flex items-start gap-3 rounded-xl p-4"
                      style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
                    >
                      <div
                        className="flex h-8 w-8 items-center justify-center rounded-lg flex-shrink-0 mt-0.5"
                        style={{ background: "rgba(45,189,182,0.10)", border: "1px solid rgba(45,189,182,0.18)" }}
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: "var(--brand-teal)" }} />
                      </div>
                      <div className="min-w-0">
                        <div
                          className="truncate text-sm font-semibold"
                          style={{ color: "var(--text-primary)" }}
                        >
                          {preview.job.filename}
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                          {preview.rows.length} rows · {preview.fields.length} columns detected
                        </div>
                      </div>
                    </div>

                    {/* Warning report */}
                    <WarningReport warnings={preview.warnings} errors={preview.errors} />

                    {/* Field mapping */}
                    <div
                      className="rounded-xl overflow-hidden"
                      style={{ border: "1px solid var(--border-subtle)" }}
                    >
                      <div
                        className="flex items-center justify-between px-4 py-3"
                        style={{
                          background: "var(--bg-sidebar)",
                          borderBottom: "1px solid var(--border-subtle)",
                        }}
                      >
                        <span
                          className="text-[11px] font-semibold uppercase tracking-wider"
                          style={{ color: "var(--text-tertiary)" }}
                        >
                          Field Mapping
                        </span>
                        <span
                          className="text-[10px] font-medium px-1.5 py-0.5 rounded"
                          style={{
                            background: mappingReady ? "rgba(45,189,182,0.12)" : "rgba(245,158,11,0.12)",
                            color: mappingReady ? "var(--brand-teal)" : "#F5A623",
                          }}
                        >
                          {mappingReady ? "Ready" : "Task Name required"}
                        </span>
                      </div>
                      <div
                        className="max-h-[380px] overflow-auto divide-y"
                        style={{ background: "var(--bg-editor)" }}
                      >
                        {IMPORT_FIELDS.map(([field, label]) => (
                          <div
                            key={field}
                            className="grid grid-cols-[110px_1fr] items-center gap-3 px-4 py-2.5"
                          >
                            <span
                              className="text-xs font-medium truncate"
                              style={{
                                color: field === "name" ? "var(--text-primary)" : "var(--text-secondary)",
                              }}
                            >
                              {label}
                              {field === "name" && (
                                <span style={{ color: "var(--brand-teal)" }}> *</span>
                              )}
                            </span>
                            <select
                              value={mapping[field] ?? ""}
                              onChange={(e) =>
                                setMapping((prev) => ({ ...prev, [field]: e.target.value }))
                              }
                              className="h-7 min-w-0 rounded-md px-2 text-xs outline-none transition-all"
                              style={{
                                background: "var(--bg-input)",
                                border: "1px solid var(--border-default)",
                                color: mapping[field] ? "var(--text-primary)" : "var(--text-tertiary)",
                              }}
                            >
                              <option value="">Not mapped</option>
                              {preview.fields.map((src) => (
                                <option key={src} value={src}>
                                  {src}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right: data preview table */}
                  <div
                    className="rounded-xl overflow-hidden flex flex-col"
                    style={{ border: "1px solid var(--border-subtle)" }}
                  >
                    <div
                      className="flex items-center justify-between px-4 py-3 flex-shrink-0"
                      style={{
                        background: "var(--bg-sidebar)",
                        borderBottom: "1px solid var(--border-subtle)",
                      }}
                    >
                      <span
                        className="text-[11px] font-semibold uppercase tracking-wider"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        Data Preview
                      </span>
                      <span className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
                        First {preview.rows.length} rows
                      </span>
                    </div>
                    <div className="overflow-auto flex-1" style={{ maxHeight: "480px" }}>
                      <table className="min-w-full border-separate border-spacing-0 text-xs">
                        <thead
                          className="sticky top-0"
                          style={{ background: "var(--bg-grid-header)" }}
                        >
                          <tr>
                            {preview.fields.map((f) => (
                              <th
                                key={f}
                                className="px-3 py-2.5 text-left font-semibold whitespace-nowrap"
                                style={{
                                  color: "var(--text-secondary)",
                                  borderBottom: "1px solid var(--border-default)",
                                }}
                              >
                                {f}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {preview.rows.map((row, idx) => (
                            <tr
                              key={idx}
                              style={{
                                background:
                                  idx % 2 === 0 ? "var(--bg-editor)" : "var(--bg-grid-alt)",
                              }}
                            >
                              {preview.fields.map((f) => (
                                <td
                                  key={f}
                                  className="max-w-[160px] truncate px-3 py-2"
                                  style={{
                                    color: "var(--text-primary)",
                                    borderBottom: "1px solid var(--border-subtle)",
                                  }}
                                >
                                  {row[f]}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* ── Dialog footer ── */}
            <div
              className="flex items-center justify-between px-6 py-4"
              style={{
                borderTop: "1px solid var(--border-subtle)",
                background: "var(--bg-sidebar)",
              }}
            >
              <p className="text-xs max-w-sm" style={{ color: "var(--text-tertiary)" }}>
                {preview?.job.status === "failed"
                  ? "Fix blocking errors before importing."
                  : preview && !mappingReady
                  ? "Map the Task Name field to continue."
                  : "Import creates tasks, links dependencies, and triggers full recalculation."}
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setWizardOpen(false); resetWizard(); }}
                  className="h-9 rounded-lg px-4 text-sm font-medium transition-colors"
                  style={{
                    color: "var(--text-secondary)",
                    background: "transparent",
                    border: "1px solid var(--border-default)",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--bg-hover)";
                    e.currentTarget.style.color = "var(--text-primary)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                    e.currentTarget.style.color = "var(--text-secondary)";
                  }}
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={confirmImport}
                  disabled={!preview || preview.errors.length > 0 || !mappingReady || busy}
                  className="flex items-center gap-2 h-9 rounded-lg px-5 text-sm font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
                  onMouseEnter={(e) => {
                    if (!e.currentTarget.disabled)
                      e.currentTarget.style.background = "var(--brand-teal-hover)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "var(--brand-teal)";
                  }}
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Import
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Helpers ────────────────────────────────────────────────────────────── */
function openDownload(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/* ─── Warning report sub-component ─────────────────────────────────────── */
function WarningReport({ warnings, errors }: { warnings: string[]; errors: string[] }) {
  if (errors.length === 0 && warnings.length === 0) {
    return (
      <div
        className="flex items-center gap-2 rounded-xl px-4 py-3 text-xs font-medium"
        style={{
          background: "rgba(72,187,120,0.08)",
          border: "1px solid rgba(72,187,120,0.18)",
          color: "#9AE6B4",
        }}
      >
        <Check className="h-3.5 w-3.5 flex-shrink-0" />
        No validation issues found
      </div>
    );
  }

  return (
    <div
      className="rounded-xl overflow-hidden"
      style={{ border: "1px solid var(--border-subtle)" }}
    >
      <div
        className="flex items-center justify-between px-4 py-3"
        style={{
          background: "var(--bg-sidebar)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5" style={{ color: "#F5A623" }} />
          <span
            className="text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--text-tertiary)" }}
          >
            Validation
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          {errors.length > 0 && (
            <span
              className="px-1.5 py-0.5 rounded font-semibold"
              style={{ background: "rgba(245,101,101,0.12)", color: "#FC8181" }}
            >
              {errors.length} error{errors.length !== 1 ? "s" : ""}
            </span>
          )}
          {warnings.length > 0 && (
            <span
              className="px-1.5 py-0.5 rounded font-semibold"
              style={{ background: "rgba(245,158,11,0.12)", color: "#FCD34D" }}
            >
              {warnings.length} warning{warnings.length !== 1 ? "s" : ""}
            </span>
          )}
        </div>
      </div>

      <div className="max-h-32 overflow-auto divide-y p-2 space-y-1"
        style={{ background: "var(--bg-editor)" }}
      >
        {errors.map((err, i) => (
          <div
            key={`e-${i}`}
            className="rounded-lg px-3 py-2 text-xs font-medium"
            style={{ background: "rgba(245,101,101,0.08)", color: "#FC8181" }}
          >
            {err}
          </div>
        ))}
        {warnings.map((w, i) => (
          <div
            key={`w-${i}`}
            className="rounded-lg px-3 py-2 text-xs"
            style={{ background: "rgba(245,158,11,0.08)", color: "#FCD34D" }}
          >
            {w}
          </div>
        ))}
      </div>
    </div>
  );
}