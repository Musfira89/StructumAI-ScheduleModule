"use client";

// ═══════════════════════════════════════════════════════════════
// DEPENDENCY EDITOR PANEL — Redesigned UI
//
// Improvements:
//   - Full-panel dark card feel with teal accent strip
//   - Predecessors / Successors in clear labeled sections with
//     count badges
//   - Each dep row is a proper card: task name prominent,
//     type pill + lag chip + unit — all readable at a glance
//   - Driving badge elevated with amber glow
//   - Delete revealed on hover with smooth transition
//   - Empty states with subtle illustration text
//   - Responsive: no horizontal scroll at any width
// ═══════════════════════════════════════════════════════════════

import { useState, useCallback } from "react";
import { X, ArrowRight, ArrowLeft, Trash2, Link2 } from "lucide-react";
import type { Task, Dependency, LinkType, LagUnit } from "@/types";

interface DependencyEditorPanelProps {
  task: Task;
  taskMap: Map<string, Task>;
  predecessors: Dependency[];
  successors: Dependency[];
  onUpdateDep: (depId: string, patch: { link_type?: LinkType; lag_value?: number; lag_unit?: LagUnit }) => void;
  onDeleteDep: (depId: string) => void;
  onClose: () => void;
}

const LINK_TYPE_OPTIONS: LinkType[] = ["FS", "SS", "FF", "SF"];
const LAG_UNIT_OPTIONS: { value: LagUnit; label: string }[] = [
  { value: "d", label: "days" },
  { value: "h", label: "hours" },
  { value: "m", label: "min" },
  { value: "w", label: "weeks" },
];

// Subtle color for each link type
const LINK_TYPE_COLOR: Record<LinkType, string> = {
  FS: "bg-teal-500/15 text-teal-400 border-teal-500/25",
  SS: "bg-blue-500/15 text-blue-400 border-blue-500/25",
  FF: "bg-violet-500/15 text-violet-400 border-violet-500/25",
  SF: "bg-orange-500/15 text-orange-400 border-orange-500/25",
};

export function DependencyEditorPanel({
  task,
  taskMap,
  predecessors,
  successors,
  onUpdateDep,
  onDeleteDep,
  onClose,
}: DependencyEditorPanelProps) {
  return (
    <div className="scheduler-panel flex h-full w-full min-w-0 flex-col">
      {/* ── Header ─────────────────────────────────────── */}
      <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--sched-border)] px-3 py-2.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-primary,#2DBDB6)]/15">
          <Link2 className="h-3.5 w-3.5 text-[var(--color-primary,#2DBDB6)]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-widest text-[var(--sched-text-muted)]">
            Dependencies
          </div>
          <div className="truncate text-[13px] font-semibold leading-tight text-[var(--sched-text)]">
            {task.name}
          </div>
        </div>
        <button
          onClick={onClose}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--sched-text-muted)] transition-colors hover:bg-[var(--sched-hover)] hover:text-[var(--sched-text)]"
          aria-label="Close"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* ── Body ───────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">

        {/* Predecessors section */}
        <DepSection
          title="Predecessors"
          count={predecessors.length}
          icon={<ArrowLeft className="h-3 w-3" />}
          accentClass="text-[var(--color-primary,#2DBDB6)]"
          emptyText="No predecessors — this task has no upstream constraints."
        >
          {predecessors.map((dep) => (
            <DepRow
              key={dep.id}
              dep={dep}
              linkedTask={taskMap.get(dep.predecessor_task_uid)}
              direction="predecessor"
              onUpdate={onUpdateDep}
              onDelete={onDeleteDep}
            />
          ))}
        </DepSection>

        {/* Divider */}
        <div className="mx-3 border-t border-[var(--sched-border)]" />

        {/* Successors section */}
        <DepSection
          title="Successors"
          count={successors.length}
          icon={<ArrowRight className="h-3 w-3" />}
          accentClass="text-slate-400"
          emptyText="No successors — nothing depends on this task yet."
        >
          {successors.map((dep) => (
            <DepRow
              key={dep.id}
              dep={dep}
              linkedTask={taskMap.get(dep.successor_task_uid)}
              direction="successor"
              onUpdate={onUpdateDep}
              onDelete={onDeleteDep}
            />
          ))}
        </DepSection>
      </div>
    </div>
  );
}

// ── Section wrapper ──────────────────────────────────────────────

function DepSection({
  title,
  count,
  icon,
  accentClass,
  emptyText,
  children,
}: {
  title: string;
  count: number;
  icon: React.ReactNode;
  accentClass: string;
  emptyText: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-3 py-3">
      {/* Section header */}
      <div className="mb-2 flex items-center gap-1.5">
        <span className={`flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest ${accentClass}`}>
          {icon}
          {title}
        </span>
        <span className="rounded-full bg-[var(--sched-hover)] px-1.5 py-px text-[10px] font-bold text-[var(--sched-text-muted)]">
          {count}
        </span>
      </div>

      {count === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--sched-border)] px-3 py-3 text-[11px] italic text-[var(--sched-text-subtle)]">
          {emptyText}
        </p>
      ) : (
        <div className="space-y-2">{children}</div>
      )}
    </div>
  );
}

// ── Single dependency row ────────────────────────────────────────

function DepRow({
  dep,
  linkedTask,
  direction,
  onUpdate,
  onDelete,
}: {
  dep: Dependency;
  linkedTask: Task | undefined;
  direction: "predecessor" | "successor";
  onUpdate: (depId: string, patch: { link_type?: LinkType; lag_value?: number; lag_unit?: LagUnit }) => void;
  onDelete: (depId: string) => void;
}) {
  const [editingLag, setEditingLag] = useState(false);
  const [lagInput, setLagInput] = useState(`${dep.lag_value}`);

  const handleLagCommit = useCallback(() => {
    const val = parseFloat(lagInput);
    if (!isNaN(val)) onUpdate(dep.id, { lag_value: val });
    setEditingLag(false);
  }, [lagInput, dep.id, onUpdate]);

  const isDriving = dep.is_driving && direction === "predecessor";

  return (
    <div className="group relative overflow-hidden rounded-lg border border-[var(--sched-border)] bg-[var(--sched-surface)] transition-all hover:border-[var(--sched-border-hover,rgba(255,255,255,0.12))] hover:shadow-md">
      {/* Left accent strip — teal for driving, subtle otherwise */}
      <div
        className={`absolute left-0 top-0 h-full w-0.5 transition-colors ${
          isDriving
            ? "bg-amber-400"
            : "bg-[var(--color-primary,#2DBDB6)]/30 group-hover:bg-[var(--color-primary,#2DBDB6)]/60"
        }`}
      />

      <div className="px-3 py-2.5 pl-4">
        {/* Task identity row */}
        <div className="flex min-w-0 items-start gap-2">
          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--sched-text)]">
            {linkedTask
              ? `${linkedTask.display_id}. ${linkedTask.name}`
              : <span className="italic text-[var(--sched-text-subtle)]">(deleted task)</span>}
          </span>

          {isDriving && (
            <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-400">
              ⚡ Driving
            </span>
          )}
        </div>

        {/* Controls row */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">

          {/* Link type pill */}
          <div className="relative">
            <select
              value={dep.link_type}
              onChange={(e) => onUpdate(dep.id, { link_type: e.target.value as LinkType })}
              className={`h-6 appearance-none rounded-md border px-2 pr-5 text-[11px] font-bold font-mono outline-none transition-colors focus:ring-1 focus:ring-[var(--color-primary,#2DBDB6)]/40 ${LINK_TYPE_COLOR[dep.link_type]} bg-transparent cursor-pointer`}
            >
              {LINK_TYPE_OPTIONS.map((lt) => (
                <option key={lt} value={lt}>{lt}</option>
              ))}
            </select>
            {/* custom chevron for the select */}
            <svg className="pointer-events-none absolute right-1.5 top-1.5 h-2.5 w-2.5 opacity-60" viewBox="0 0 10 10" fill="currentColor">
              <path d="M2 3.5 L5 6.5 L8 3.5" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round"/>
            </svg>
          </div>

          {/* Lag value chip */}
          {editingLag ? (
            <input
              type="text"
              value={lagInput}
              onChange={(e) => setLagInput(e.target.value)}
              onBlur={handleLagCommit}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleLagCommit();
                if (e.key === "Escape") setEditingLag(false);
              }}
              autoFocus
              className="h-6 w-12 rounded-md border border-[var(--color-primary,#2DBDB6)]/50 bg-[var(--sched-panel)] px-1 text-center text-[11px] font-mono text-[var(--sched-text)] outline-none ring-1 ring-[var(--color-primary,#2DBDB6)]/30"
            />
          ) : (
            <button
              onClick={() => { setLagInput(`${dep.lag_value}`); setEditingLag(true); }}
              title="Click to edit lag"
              className="h-6 rounded-md border border-[var(--sched-border)] bg-[var(--sched-panel)] px-2 text-[11px] font-mono text-[var(--sched-text-muted)] transition-colors hover:border-[var(--color-primary,#2DBDB6)]/40 hover:text-[var(--sched-text)]"
            >
              {dep.lag_value >= 0 ? "+" : ""}
              {dep.lag_value}
            </button>
          )}

          {/* Lag unit */}
          <select
            value={dep.lag_unit}
            onChange={(e) => onUpdate(dep.id, { lag_unit: e.target.value as LagUnit })}
            className="h-6 appearance-none rounded-md border border-[var(--sched-border)] bg-[var(--sched-panel)] px-2 text-[11px] text-[var(--sched-text-muted)] outline-none transition-colors focus:border-[var(--color-primary,#2DBDB6)]/50 cursor-pointer"
          >
            {LAG_UNIT_OPTIONS.map((u) => (
              <option key={u.value} value={u.value}>{u.label}</option>
            ))}
          </select>

          {/* Delete — visible on row hover */}
          <button
            onClick={() => onDelete(dep.id)}
            title="Remove dependency"
            className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--sched-text-subtle)] opacity-0 transition-all hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
}