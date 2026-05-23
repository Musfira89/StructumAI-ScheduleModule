"use client";

// ═══════════════════════════════════════════════════════════════
// TASK DETAILS PANEL — Right-side rail for editing a single task
// ═══════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  AlertCircle,
  AlarmClock,
  Archive,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  Diamond,
  FileText,
  Flag,
  FolderOpen,
  Info,
  Link2,
  Lock,
  MapPin,
  Percent,
  Search,
  X,
} from "lucide-react";
import type { Calendar, Dependency, Task, TaskUpdate } from "@/types";

type Section = "details" | "progress" | "predecessors" | "explain";

interface TaskDetailsPanelProps {
  task: Task;
  calendars: Calendar[];
  hoursPerDay: number;
  onUpdateTask: (taskUid: string, updates: Partial<TaskUpdate>) => void;
  predecessors: Dependency[];
  taskMap: Map<string, Task>;
  initialSection?: Section;
  onClose: () => void;
}

/* ── Duration helpers ─────────────────────────────────────── */
function formatDuration(minutes: number, hpd: number): string {
  if (minutes === 0) return "0d";
  const days = minutes / (hpd * 60);
  if (Number.isInteger(days)) return `${days}d`;
  return `${days.toFixed(1)}d`;
}

function parseDurationInput(input: string, hpd: number): number | null {
  const m = input.trim().match(/^(\d+(?:\.\d+)?)\s*(m|h|d|w)?$/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = (m[2] || "d").toLowerCase();
  if (unit === "m") return val;
  if (unit === "h") return val * 60;
  if (unit === "d") return val * hpd * 60;
  if (unit === "w") return val * 5 * hpd * 60;
  return null;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

function toInputDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toISOString().slice(0, 10);
  } catch {
    return "";
  }
}

const CONSTRAINT_LABELS: Record<string, string> = {
  ASAP: "As Soon As Possible",
  SNET: "Start No Earlier Than",
  FNET: "Finish No Earlier Than",
  MSO: "Must Start On",
  MFO: "Must Finish On",
};

const LINK_TYPE_LABELS: Record<string, string> = {
  FS: "Finish-to-Start",
  SS: "Start-to-Start",
  FF: "Finish-to-Finish",
  SF: "Start-to-Finish",
};

export function TaskDetailsPanel({
  task,
  calendars,
  hoursPerDay,
  onUpdateTask,
  predecessors,
  taskMap,
  initialSection = "details",
  onClose,
}: TaskDetailsPanelProps) {
  const [activeSection, setActiveSection] = useState<Section>(initialSection);
  const [nameInput, setNameInput] = useState(task.name);
  const [durationInput, setDurationInput] = useState(
    formatDuration(task.duration_minutes, hoursPerDay)
  );
  const [percentInput, setPercentInput] = useState(String(task.percent_complete ?? 0));
  const [constraintType, setConstraintType] = useState(task.constraint_type ?? "ASAP");
  const [constraintDate, setConstraintDate] = useState(toInputDate(task.constraint_date));
  const [deadline, setDeadline] = useState(toInputDate(task.deadline));
  const [notes, setNotes] = useState(task.notes ?? "");
  const [actualStart, setActualStart] = useState(toInputDate(task.actual_start));
  const [actualFinish, setActualFinish] = useState(toInputDate(task.actual_finish));

  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNameInput(task.name);
    setDurationInput(formatDuration(task.duration_minutes, hoursPerDay));
    setPercentInput(String(task.percent_complete ?? 0));
    setConstraintType(task.constraint_type ?? "ASAP");
    setConstraintDate(toInputDate(task.constraint_date));
    setDeadline(toInputDate(task.deadline));
    setNotes(task.notes ?? "");
    setActualStart(toInputDate(task.actual_start));
    setActualFinish(toInputDate(task.actual_finish));
  }, [task, hoursPerDay]);

  const commitName = useCallback(() => {
    const trimmed = nameInput.trim();
    if (trimmed && trimmed !== task.name) onUpdateTask(task.task_uid, { name: trimmed });
  }, [nameInput, task.name, task.task_uid, onUpdateTask]);

  const commitDuration = useCallback(() => {
    const mins = parseDurationInput(durationInput, hoursPerDay);
    if (mins !== null && mins !== task.duration_minutes)
      onUpdateTask(task.task_uid, { duration_minutes: mins });
  }, [durationInput, hoursPerDay, task.duration_minutes, task.task_uid, onUpdateTask]);

  const commitPercent = useCallback(() => {
    const val = parseFloat(percentInput);
    if (!isNaN(val) && val >= 0 && val <= 100 && val !== task.percent_complete)
      onUpdateTask(task.task_uid, { percent_complete: val });
  }, [percentInput, task.percent_complete, task.task_uid, onUpdateTask]);

  const commitConstraint = useCallback(
    (type: string) => {
      const updates: Partial<TaskUpdate> = { constraint_type: type as Task["constraint_type"] };
      if (type === "ASAP") updates.constraint_date = null;
      onUpdateTask(task.task_uid, updates);
      setConstraintType(type as Task["constraint_type"]);
    },
    [task.task_uid, onUpdateTask]
  );

  const commitConstraintDate = useCallback(
    (dateStr: string) => {
      setConstraintDate(dateStr);
      if (dateStr) onUpdateTask(task.task_uid, { constraint_date: new Date(dateStr).toISOString() });
    },
    [task.task_uid, onUpdateTask]
  );

  const commitDeadline = useCallback(
    (dateStr: string) => {
      setDeadline(dateStr);
      onUpdateTask(task.task_uid, { deadline: dateStr ? new Date(dateStr).toISOString() : null });
    },
    [task.task_uid, onUpdateTask]
  );

  const commitNotes = useCallback(() => {
    if (notes !== (task.notes ?? "")) onUpdateTask(task.task_uid, { notes: notes || null });
  }, [notes, task.notes, task.task_uid, onUpdateTask]);

  const commitActualStart = useCallback(
    (dateStr: string) => {
      setActualStart(dateStr);
      onUpdateTask(task.task_uid, { actual_start: dateStr ? new Date(dateStr).toISOString() : null });
    },
    [task.task_uid, onUpdateTask]
  );

  const commitActualFinish = useCallback(
    (dateStr: string) => {
      setActualFinish(dateStr);
      onUpdateTask(task.task_uid, { actual_finish: dateStr ? new Date(dateStr).toISOString() : null });
    },
    [task.task_uid, onUpdateTask]
  );

  const needsDate = constraintType !== "ASAP";

  const SECTIONS: { id: Section; icon: React.ReactNode; label: string }[] = [
    { id: "details",      icon: <FileText className="h-3 w-3" />,  label: "Details"      },
    { id: "progress",     icon: <Percent  className="h-3 w-3" />,  label: "Progress"     },
    { id: "predecessors", icon: <Link2    className="h-3 w-3" />,  label: "Predecessors" },
    { id: "explain",      icon: <Info     className="h-3 w-3" />,  label: "Explain"      },
  ];

  const fieldRow = (label: string, children: React.ReactNode) => (
    <div className="grid grid-cols-[110px_1fr] items-center gap-2 py-2">
      <span className="text-[11px] font-medium" style={{ color: "var(--text-tertiary, #71717A)" }}>
        {label}
      </span>
      {children}
    </div>
  );

  const readonlyField = (label: string, value: string) =>
    fieldRow(
      label,
      <span className="text-xs" style={{ color: "var(--text-secondary, #A1A1AA)" }}>
        {value}
      </span>
    );

  const inputCls = "h-7 w-full rounded-md px-2 text-xs outline-none";
  const inputStyle = {
    background: "var(--bg-input, #3C3C42)",
    border: "1px solid var(--border-default, #3F3F46)",
    color: "var(--text-primary, #D4D4D8)",
  };

  return (
    // ── Outer shell: full height, flex column, no overflow ─────
    <div
      className="flex h-full min-w-[360px] flex-col overflow-hidden"
      style={{
        background: "var(--bg-panel, #2D2D32)",
        borderLeft: "1px solid var(--border-default, #3F3F46)",
      }}
    >
      {/* ── Header ─────────────────────────────────────────────── */}
      <div
        className="flex shrink-0 items-center justify-between px-4 py-3"
        style={{ borderBottom: "1px solid var(--border-subtle, #353539)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0" style={{ color: "var(--brand-teal, #2DBDB6)" }} />
          <span className="truncate text-sm font-semibold" style={{ color: "var(--text-primary, #D4D4D8)" }}>
            Task Details
          </span>
          <span
            className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px]"
            style={{ background: "var(--bg-input, #3C3C42)", color: "var(--text-tertiary, #71717A)" }}
          >
            #{task.display_id}
          </span>
        </div>
        <button
          onClick={onClose}
          className="rounded-md p-1 transition-colors hover:bg-white/5"
          style={{ color: "var(--text-tertiary, #71717A)" }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* ── Section tabs ───────────────────────────────────────── */}
      <div
        className="flex shrink-0 items-center gap-1 px-3 py-2"
        style={{ borderBottom: "1px solid var(--border-subtle, #353539)" }}
      >
        {SECTIONS.map(({ id, icon, label }) => (
          <button
            key={id}
            onClick={() => setActiveSection(id)}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
            style={{
              background: activeSection === id ? "var(--bg-input, #3C3C42)" : "transparent",
              color: activeSection === id ? "var(--text-primary, #D4D4D8)" : "var(--text-tertiary, #71717A)",
            }}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      {/* ── Scrollable content ─────────────────────────────────── */}
      {/* KEY FIX: flex-1 + min-h-0 + overflow-y-auto ensures this
          area grows to fill remaining height and scrolls internally
          instead of bleeding outside the panel. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">

        {/* ─── Details ──────────────────────────────────────── */}
        {activeSection === "details" && (
          <div className="space-y-1">
            {fieldRow(
              "Name",
              <input
                ref={nameRef}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => e.key === "Enter" && commitName()}
                className={inputCls}
                style={inputStyle}
              />
            )}

            {!task.is_summary &&
              fieldRow(
                "Duration",
                <input
                  value={durationInput}
                  onChange={(e) => setDurationInput(e.target.value)}
                  onBlur={commitDuration}
                  onKeyDown={(e) => e.key === "Enter" && commitDuration()}
                  className="h-7 w-24 rounded-md px-2 font-mono text-xs outline-none"
                  style={inputStyle}
                />
              )}

            {readonlyField("Start", formatDate(task.start_at))}
            {readonlyField("Finish", formatDate(task.finish_at))}

            {/* Type / Milestone control.
                - Summary status is derived from having children and is
                  not user-editable, so we just show it as a read-only
                  badge in that case.
                - For all other tasks, expose an interactive Milestone
                  toggle so the user can flip is_milestone on or off
                  for ANY task (per client request: "add an option to
                  deactivate milestone"). Flipping ON zeroes the
                  duration; flipping OFF restores a 1-workday default
                  if duration was 0 so the bar doesn't disappear. */}
            {task.is_summary ? (
              readonlyField("Type", "Summary")
            ) : (
              fieldRow(
                "Milestone",
                <div
                  className="flex items-center justify-between gap-3 rounded-md px-2 py-2"
                  style={{
                    background: "var(--bg-input, #3C3C42)",
                    border: "1px solid var(--border-default, #3F3F46)",
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                      style={{
                        background: task.is_milestone
                          ? "rgba(236, 201, 75, 0.20)"
                          : "rgba(113, 113, 122, 0.16)",
                        color: task.is_milestone
                          ? "var(--color-milestone, #ECC94B)"
                          : "var(--text-tertiary, #71717A)",
                      }}
                    >
                      <Diamond
                        className="h-3.5 w-3.5"
                        strokeWidth={2.5}
                        fill={
                          task.is_milestone
                            ? "var(--color-milestone, #ECC94B)"
                            : "transparent"
                        }
                      />
                    </span>
                    <div className="min-w-0">
                      <div
                        className="truncate text-xs font-semibold"
                        style={{ color: "var(--text-primary, #D4D4D8)" }}
                      >
                        {task.is_milestone
                          ? "Milestone — zero duration"
                          : "Regular task"}
                      </div>
                      <div
                        className="truncate text-[11px]"
                        style={{ color: "var(--text-tertiary, #71717A)" }}
                      >
                        {task.is_milestone
                          ? "Renders as a diamond on the Gantt"
                          : "Toggle on to mark as a milestone"}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={task.is_milestone}
                    onClick={() => {
                      // Flipping ON: force duration to 0 (spec: "Milestones
                      // remain zero-duration and should not inflate into
                      // ordinary bars").
                      // Flipping OFF: if the user had a 0-duration task,
                      // restore 1 workday so the bar reappears.
                      if (task.is_milestone) {
                        const restoreMins = Math.max(
                          60,
                          Math.round(hoursPerDay * 60)
                        );
                        onUpdateTask(task.task_uid, {
                          is_milestone: false,
                          ...(task.duration_minutes <= 0
                            ? { duration_minutes: restoreMins }
                            : {}),
                        });
                      } else {
                        onUpdateTask(task.task_uid, {
                          is_milestone: true,
                          duration_minutes: 0,
                        });
                      }
                    }}
                    className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                    style={{
                      background: task.is_milestone
                        ? "var(--color-milestone, #ECC94B)"
                        : "var(--border-default, #3F3F46)",
                    }}
                  >
                    <span
                      className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                      style={{
                        transform: task.is_milestone
                          ? "translateX(18px)"
                          : "translateX(2px)",
                      }}
                    />
                  </button>
                </div>
              )
            )}

            {!task.is_summary && (
              <>
                {fieldRow(
                  "Constraint",
                  <select
                    value={constraintType}
                    onChange={(e) => commitConstraint(e.target.value)}
                    className="h-7 w-full cursor-pointer rounded-md px-2 text-xs outline-none"
                    style={inputStyle}
                  >
                    {Object.entries(CONSTRAINT_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>{label}</option>
                    ))}
                  </select>
                )}

                {needsDate &&
                  fieldRow(
                    "Constraint Date",
                    <input
                      type="date"
                      value={constraintDate}
                      onChange={(e) => commitConstraintDate(e.target.value)}
                      className={inputCls}
                      style={inputStyle}
                    />
                  )}

                {fieldRow(
                  "Deadline",
                  <input
                    type="date"
                    value={deadline}
                    onChange={(e) => commitDeadline(e.target.value)}
                    className={inputCls}
                    style={inputStyle}
                  />
                )}

                {fieldRow(
                  "Calendar",
                  <select
                    value={task.calendar_id ?? ""}
                    onChange={(e) =>
                      onUpdateTask(task.task_uid, {
                        calendar_id: e.target.value || null,
                      })
                    }
                    className="h-7 w-full cursor-pointer rounded-md px-2 text-xs outline-none"
                    style={inputStyle}
                  >
                    <option value="">Project default</option>
                    {calendars.map((calendar) => (
                      <option key={calendar.id} value={calendar.id}>
                        {calendar.name}
                        {calendar.is_default ? " (Default)" : ""}
                      </option>
                    ))}
                  </select>
                )}

                {fieldRow(
                  "Inspection",
                  <div
                    className="flex items-center justify-between gap-3 rounded-md px-2 py-2"
                    style={{
                      background: "var(--bg-input, #3C3C42)",
                      border: "1px solid var(--border-default, #3F3F46)",
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                        style={{
                          background: task.is_permit_inspection
                            ? "rgba(245, 158, 11, 0.18)"
                            : "rgba(113, 113, 122, 0.16)",
                          color: task.is_permit_inspection
                            ? "var(--gantt-inspection, #F59E0B)"
                            : "var(--text-tertiary, #71717A)",
                        }}
                      >
                        <Search className="h-3.5 w-3.5" strokeWidth={2.5} />
                      </span>
                      <div className="min-w-0">
                        <div
                          className="truncate text-xs font-semibold"
                          style={{ color: "var(--text-primary, #D4D4D8)" }}
                        >
                          {task.is_permit_inspection
                            ? "Inspection task enabled"
                            : "Inspection task disabled"}
                        </div>
                        <div
                          className="truncate text-[11px]"
                          style={{ color: "var(--text-tertiary, #71717A)" }}
                        >
                          Highlights the task in the grid and Gantt.
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={task.is_permit_inspection}
                      onClick={() =>
                        onUpdateTask(task.task_uid, {
                          is_permit_inspection: !task.is_permit_inspection,
                        })
                      }
                      className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                      style={{
                        background: task.is_permit_inspection
                          ? "var(--gantt-inspection, #F59E0B)"
                          : "var(--border-default, #3F3F46)",
                      }}
                    >
                      <span
                        className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                        style={{
                          transform: task.is_permit_inspection
                            ? "translateX(18px)"
                            : "translateX(2px)",
                        }}
                      />
                    </button>
                  </div>
                )}
              </>
            )}

            {readonlyField("Critical", task.is_critical ? "Yes" : "No")}

            {task.total_float_min !== null &&
              readonlyField("Total Float", formatDuration(task.total_float_min ?? 0, hoursPerDay))}

            {/* Per-day weekend override toggles — only for normal/milestone tasks, not summary */}
            {!task.is_summary && (
              <div className="grid grid-cols-[110px_1fr] items-start gap-2 py-2">
                <span className="pt-1 text-[11px] font-medium" style={{ color: "var(--text-tertiary, #71717A)" }}>
                  Weekend Overrides
                </span>
                <div className="flex flex-col gap-1.5">
                  {(["sat", "sun"] as const).map((day) => {
                    const field = day === "sat" ? "sat_work_override" : "sun_work_override";
                    const otherField =
                      day === "sat" ? "sun_work_override" : "sat_work_override";
                    const active = Boolean(task[field]) || Boolean(task.weekend_work_override);
                    const label = day === "sat" ? "Saturday" : "Sunday";
                    return (
                      <div key={day} className="flex items-center gap-2">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={active}
                          onClick={() => {
                            const updates: Partial<TaskUpdate> = {
                              weekend_work_override: false,
                              [field]: !active,
                            };
                            if (task.weekend_work_override) {
                              updates[otherField] = true;
                            }
                            onUpdateTask(task.task_uid, updates);
                          }}
                          className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                          style={{
                            background: active
                              ? "var(--brand-teal, #2DBDB6)"
                              : "var(--border-default, #3F3F46)",
                          }}
                        >
                          <span
                            className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                            style={{
                              transform: active ? "translateX(18px)" : "translateX(2px)",
                            }}
                          />
                        </button>
                        <span className="text-[11px]" style={{ color: "var(--text-secondary, #A0A0A8)" }}>
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Notes — textarea grows naturally; outer div scrolls */}
            <div className="pt-2">
              <span
                className="mb-1 block text-[11px] font-medium"
                style={{ color: "var(--text-tertiary, #71717A)" }}
              >
                Notes
              </span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={commitNotes}
                rows={4}
                className="w-full resize-none rounded-md px-2 py-1.5 text-xs outline-none"
                style={{
                  background: "var(--bg-input, #3C3C42)",
                  border: "1px solid var(--border-default, #3F3F46)",
                  color: "var(--text-primary, #D4D4D8)",
                }}
                placeholder="Add notes…"
              />
            </div>
          </div>
        )}

        {/* ─── Progress ─────────────────────────────────────── */}
        {activeSection === "progress" && (
          <div className="space-y-1">
            {fieldRow(
              "% Complete",
              <div className="flex items-center gap-2">
                <input
                  value={percentInput}
                  onChange={(e) => setPercentInput(e.target.value)}
                  onBlur={commitPercent}
                  onKeyDown={(e) => e.key === "Enter" && commitPercent()}
                  className="h-7 w-16 rounded-md px-2 font-mono text-xs outline-none"
                  style={inputStyle}
                />
                <div
                  className="h-1.5 flex-1 overflow-hidden rounded-full"
                  style={{ background: "var(--bg-input, #3C3C42)" }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, parseFloat(percentInput) || 0))}%`,
                      background: "var(--brand-teal, #2DBDB6)",
                    }}
                  />
                </div>
              </div>
            )}

            {fieldRow(
              "Actual Start",
              <input
                type="date"
                value={actualStart}
                onChange={(e) => commitActualStart(e.target.value)}
                className={inputCls}
                style={inputStyle}
              />
            )}

            {fieldRow(
              "Actual Finish",
              <input
                type="date"
                value={actualFinish}
                onChange={(e) => commitActualFinish(e.target.value)}
                className={inputCls}
                style={inputStyle}
              />
            )}

            {readonlyField("Remaining", formatDuration(task.remaining_minutes ?? task.duration_minutes, hoursPerDay))}
            {readonlyField("Scheduled Start", formatDate(task.start_at))}
            {readonlyField("Scheduled Finish", formatDate(task.finish_at))}
            {task.early_start && readonlyField("Early Start", formatDate(task.early_start))}
            {task.late_finish && readonlyField("Late Finish", formatDate(task.late_finish))}
          </div>
        )}

        {/* ─── Predecessors ─────────────────────────────────── */}
        {activeSection === "predecessors" && (
          <div>
            {predecessors.length === 0 ? (
              <div
                className="py-8 text-center text-xs"
                style={{ color: "var(--text-tertiary, #71717A)" }}
              >
                No predecessors
              </div>
            ) : (
              <div className="space-y-1">
                {predecessors.map((dep) => {
                  const pred = taskMap.get(dep.predecessor_task_uid);
                  return (
                    <div
                      key={dep.id}
                      className="flex items-center gap-2 rounded-md px-3 py-2"
                      style={{
                        background: "var(--bg-input, #3C3C42)",
                        border: "1px solid var(--border-subtle, #353539)",
                      }}
                    >
                      <span
                        className="w-6 rounded text-center font-mono text-[10px]"
                        style={{
                          background: "var(--bg-editor, #1E1E22)",
                          color: "var(--text-tertiary, #71717A)",
                          padding: "1px 4px",
                        }}
                      >
                        {pred?.display_id ?? "?"}
                      </span>
                      <span className="flex-1 truncate text-xs" style={{ color: "var(--text-primary, #D4D4D8)" }}>
                        {pred?.name ?? "Unknown"}
                      </span>
                      <span className="font-mono text-[10px]" style={{ color: "var(--brand-teal, #2DBDB6)" }}>
                        {dep.link_type}
                        {dep.lag_value !== 0 && (
                          <>{dep.lag_value > 0 ? "+" : ""}{dep.lag_value}{dep.lag_unit}</>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ─── Explain ──────────────────────────────────────── */}
        {activeSection === "explain" && (
          <div className="space-y-3">
            <ExplainCard
              task={task}
              predecessors={predecessors}
              taskMap={taskMap}
              hoursPerDay={hoursPerDay}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   EXPLAIN CARD — lucide icons only, no emoji
══════════════════════════════════════════════════════════════ */
interface ExplainItem {
  icon: React.ReactNode;
  text: string;
  color?: string;
}

function ExplainCard({
  task,
  predecessors,
  taskMap,
  hoursPerDay,
}: {
  task: Task;
  predecessors: Dependency[];
  taskMap: Map<string, Task>;
  hoursPerDay: number;
}) {
  const items: ExplainItem[] = [];

  // 1. Driving predecessor
  const drivingDep = predecessors.find((d) => d.is_driving);
  if (drivingDep) {
    const pred = taskMap.get(drivingDep.predecessor_task_uid);
    if (pred) {
      const lagText =
        drivingDep.lag_value !== 0
          ? ` with ${drivingDep.lag_value > 0 ? "+" : ""}${drivingDep.lag_value}${drivingDep.lag_unit} lag`
          : "";
      items.push({
        icon: <Link2 className="h-3.5 w-3.5" />,
        text: `Driven by: ${pred.name} (${LINK_TYPE_LABELS[drivingDep.link_type] ?? drivingDep.link_type}${lagText}) — this predecessor's ${drivingDep.link_type.startsWith("F") ? "finish" : "start"} date determines this task's ${drivingDep.link_type.endsWith("S") ? "start" : "finish"}.`,
        color: "var(--brand-teal)",
      });
    }
  } else if (predecessors.length > 0) {
    const latestPred = predecessors.reduce<Dependency | null>((best, dep) => {
      const pred = taskMap.get(dep.predecessor_task_uid);
      if (!pred?.finish_at) return best;
      if (!best) return dep;
      const bestPred = taskMap.get(best.predecessor_task_uid);
      if (!bestPred?.finish_at) return dep;
      return new Date(pred.finish_at) > new Date(bestPred.finish_at) ? dep : best;
    }, null);
    if (latestPred) {
      const pred = taskMap.get(latestPred.predecessor_task_uid);
      if (pred) {
        items.push({
          icon: <ChevronRight className="h-3.5 w-3.5" />,
          text: `Positioned after: ${pred.name} (${latestPred.link_type}) — latest predecessor determines this task's placement.`,
        });
      }
    }
  } else if (!task.parent_id) {
    items.push({
      icon: <MapPin className="h-3.5 w-3.5" />,
      text: "No predecessors — this task starts at the project start date.",
    });
  }

  // 2. Constraint
  if (task.constraint_type && task.constraint_type !== "ASAP") {
    const label = CONSTRAINT_LABELS[task.constraint_type] ?? task.constraint_type;
    const dateStr = task.constraint_date ? formatDate(task.constraint_date) : "—";
    items.push({
      icon: <Lock className="h-3.5 w-3.5" />,
      text: `Constrained: ${label} ${dateStr} — task cannot ${task.constraint_type.startsWith("S") || task.constraint_type === "MSO" ? "start" : "finish"} ${task.constraint_type.includes("N") ? "before" : "on any date other than"} this date.`,
      color: "var(--color-constraint, #F5A623)",
    });
  }

  // 3. Critical path
  if (task.is_critical) {
    items.push({
      icon: <AlertTriangle className="h-3.5 w-3.5" />,
      text: `Critical path — total float is ${task.total_float_min === 0 ? "0d" : formatDuration(task.total_float_min ?? 0, hoursPerDay)}, so any delay directly delays the project finish.`,
      color: "var(--color-critical, #EF4444)",
    });
  } else if (task.total_float_min !== null && task.total_float_min !== undefined) {
    items.push({
      icon: <CheckCircle2 className="h-3.5 w-3.5" />,
      text: `Not on critical path — ${formatDuration(task.total_float_min, hoursPerDay)} of total float available before impacting the project finish.`,
      color: "var(--color-float-pos, #22C55E)",
    });
  }

  // 4. Deadline
  if (task.deadline) {
    const deadlineDate = new Date(task.deadline);
    const finishDate = task.finish_at ? new Date(task.finish_at) : null;
    const isMet = finishDate ? finishDate <= deadlineDate : true;
    items.push({
      icon: isMet
        ? <CalendarCheck2 className="h-3.5 w-3.5" />
        : <AlertCircle className="h-3.5 w-3.5" />,
      text: isMet
        ? `Deadline on ${formatDate(task.deadline)} — currently met (finishes ${formatDate(task.finish_at)}).`
        : `Deadline MISSED — finishes ${formatDate(task.finish_at)} but deadline was ${formatDate(task.deadline)}.`,
      color: isMet ? "var(--color-float-pos, #22C55E)" : "var(--color-critical, #EF4444)",
    });
  }

  // 5. Summary
  if (task.is_summary) {
    items.push({
      icon: <FolderOpen className="h-3.5 w-3.5" />,
      text: "Summary task — dates are computed from the earliest start and latest finish of its children.",
    });
  }

  // 6. Milestone
  if (task.is_milestone) {
    items.push({
      icon: <Diamond className="h-3.5 w-3.5" />,
      text: "Milestone — zero-duration marker. Its date is determined by its predecessors or constraint.",
    });
  }

  if (items.length === 0) {
    items.push({
      icon: <Info className="h-3.5 w-3.5" />,
      text: "No specific scheduling factors detected for this task.",
    });
  }

  return (
    <div className="space-y-2">
      {items.map((item, i) => (
        <div
          key={i}
          className="flex gap-2.5 rounded-lg px-3 py-2.5"
          style={{
            background: "var(--bg-input, #3C3C42)",
            border: "1px solid var(--border-subtle, #353539)",
          }}
        >
          <span
            className="mt-0.5 shrink-0"
            style={{ color: item.color ?? "var(--text-secondary, #A1A1AA)" }}
          >
            {item.icon}
          </span>
          <span
            className="text-xs leading-relaxed"
            style={{ color: item.color ?? "var(--text-primary, #D4D4D8)" }}
          >
            {item.text}
          </span>
        </div>
      ))}
    </div>
  );
}
