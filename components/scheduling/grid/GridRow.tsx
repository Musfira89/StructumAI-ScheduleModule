"use client";

import { memo } from "react";
import { ChevronDown, ChevronRight, Diamond, Search } from "lucide-react";
import type { Task, Dependency, ScheduleBaselineTask } from "@/types";
import { useUIStore } from "@/lib/stores/ui-store";
import { GRID_COLUMNS, ROW_HEIGHT, INDENT_PX, type ColumnDef, type ColumnField } from "./columns";
import { CellEditor } from "./CellEditor";
import {
  formatDuration,
  formatFloat,
  formatGridDate,
  formatLagSuffix,
  formatPredecessorsForTask,
  computeWbs,
  displayTaskName,
} from "@/lib/grid-helpers";
import { getProgressStatus, progressPercent } from "@/lib/progress-status";

interface GridRowProps {
  task: Task;
  tasks: Task[];
  dependencies: Dependency[];
  taskMap: Map<string, Task>;
  isSelected: boolean;
  isChecked: boolean;
  hasChildren: boolean;
  isExpanded: boolean;
  editingField: ColumnField | null;
  /** Excel-style type-to-edit seed character. When the cell editor
   *  was opened by the user pressing a printable key, this carries that
   *  character so the editor starts with the typed value instead of the
   *  cell's existing content. */
  editingSeedKey?: string | null;
  /** Excel-style cell-level focus. When non-null, the cell at that
   *  column gets a teal outline so the user can see which cell is
   *  about to be edited by Enter / F2. Pass `null` to disable
   *  per-cell highlighting (e.g. for non-selected rows). */
  focusedField?: ColumnField | null;
  columnWidths: Record<ColumnField, number>;
  columns?: ColumnDef[];
  baselineTaskMap?: Map<string, ScheduleBaselineTask>;
  onSelect: () => void;
  /** Optional — when omitted the checkbox renders as read-only (no React
   * `checked-without-onChange` warning). */
  onToggleCheck?: () => void;
  onContextMenu?: (x: number, y: number) => void;
  onToggleExpand: () => void;
  onStartEdit: (field: ColumnField) => void;
  /** Fired when the user clicks a cell to give it Excel-style cell focus. */
  onFocusCell?: (field: ColumnField) => void;
  onCommitEdit: (field: ColumnField, value: string) => void;
  onCancelEdit: () => void;
  hoursPerDay: number;
}

function GridRowInner({
  task,
  tasks,
  dependencies,
  taskMap,
  isSelected,
  isChecked,
  hasChildren,
  isExpanded,
  editingField,
  editingSeedKey = null,
  focusedField = null,
  columnWidths,
  columns = GRID_COLUMNS,
  baselineTaskMap,
  onSelect,
  onToggleCheck,
  onContextMenu,
  onToggleExpand,
  onStartEdit,
  onFocusCell,
  onCommitEdit,
  onCancelEdit,
  hoursPerDay,
}: GridRowProps) {
  const isSummary = task.is_summary || hasChildren;
  // Milestone icon driven SOLELY by the explicit `is_milestone` flag.
  // 0-duration tasks that are not flagged as milestones stay as
  // regular (zero-span) tasks.
  const isMilestone = task.is_milestone;
  const isComplete = progressPercent(task) >= 100 || !!task.actual_finish;

  // Per-row subscription: this row re-renders only when its OWN
  // recently-changed flag flips, not for any other row's change.
  const justChanged = useUIStore((s) =>
    s.recentlyChangedUids.has(task.task_uid)
  );

  const getValue = (field: ColumnField): string => {
    switch (field) {
      case "display_id":    return String(task.display_id);
      case "wbs":           return computeWbs(task.task_uid, tasks);
      case "name":          return task.name;
      case "duration":      return isMilestone ? "0d" : formatDuration(task.duration_minutes, hoursPerDay);
      case "start":         return formatGridDate(task.start_at);
      case "finish":        return formatGridDate(task.finish_at);
      case "deadline":      return formatGridDate(task.deadline);
      case "actual_start":  return formatGridDate(task.actual_start);
      case "actual_finish": return formatGridDate(task.actual_finish);
      case "remaining_duration": return formatDuration(task.remaining_minutes ?? task.duration_minutes, hoursPerDay);
      case "predecessors":  return formatPredecessorsForTask(task.task_uid, dependencies, taskMap);
      case "successors":    return formatSuccessorsForTask(task.task_uid, dependencies, taskMap);
      case "relationship_summary": return formatRelationshipSummary(task.task_uid, dependencies);
      case "status":        return getProgressStatus(task).label;
      case "percent_complete": return `${Math.round(Number(task.percent_complete))}%`;
      case "constraint":    return task.constraint_type === "ASAP" ? "" : task.constraint_type;
      case "critical":      return task.is_critical ? "Yes" : "";
      case "total_float":
        if (isComplete) return "Done";
        return formatFloat(task.total_float_min, hoursPerDay);
      case "free_float":
        if (isComplete) return "Done";
        return formatFloat(task.free_float_min, hoursPerDay);
      case "start_variance":
        return formatVariance(task.start_at, baselineTaskMap?.get(task.task_uid)?.baseline_start, hoursPerDay);
      case "finish_variance":
        return formatVariance(task.finish_at, baselineTaskMap?.get(task.task_uid)?.baseline_finish, hoursPerDay);
      case "area":               return task.area ?? "";
      case "trade":              return task.trade ?? "";
      case "zone":               return task.zone ?? "";
      case "building":           return task.building ?? "";
      case "level_floor":        return task.level_floor ?? "";
      case "work_package":       return task.work_package ?? "";
      case "responsible_company":return task.responsible_company ?? "";
      case "is_long_lead":       return task.is_long_lead ? "Yes" : "No";
      case "is_permit_inspection":return task.is_permit_inspection ? "Yes" : "No";
      case "weekend_work_override": return task.weekend_work_override ? "Yes" : "No";
    }
  };

  /* ── Row background ─────────────────────────────────────── */
  let rowBg: string;
  if (isSelected) {
    rowBg = "var(--bg-grid-selected)";
  } else if (isSummary) {
    rowBg = "var(--bg-grid-alt)";
  } else {
    rowBg = "var(--bg-grid)";
  }

  /* ── Per-field text color/weight ────────────────────────── */
  function cellColor(field: ColumnField, rawValue: string): { color: string; fontWeight: number } {
    // Summary rows: everything brighter + bold
    if (isSummary) return { color: "var(--text-bright)", fontWeight: 600 };

    switch (field) {
      case "display_id":
      case "wbs":
        return { color: "var(--text-tertiary)", fontWeight: 400 };

      case "name":
        return { color: "var(--text-bright)", fontWeight: 500 };

      case "duration":
      case "start":
      case "finish":
      case "deadline":
      case "actual_start":
      case "actual_finish":
      case "remaining_duration":
        return { color: "var(--text-primary)", fontWeight: 400 };

      case "predecessors":
      case "successors":
        return { color: "var(--text-secondary)", fontWeight: 400 };

      case "percent_complete":
        return { color: "var(--text-secondary)", fontWeight: 400 };

      case "constraint":
        return task.constraint_type === "ASAP"
          ? { color: "var(--text-disabled)", fontWeight: 400 }
          : { color: "var(--color-constraint)", fontWeight: 600 };

      case "critical":
        return task.is_critical
          ? { color: "var(--color-critical)", fontWeight: 600 }
          : { color: "var(--text-disabled)", fontWeight: 400 };

      case "total_float":
      case "free_float": {
        const floatValue = field === "total_float" ? task.total_float_min : task.free_float_min;
        if (isComplete) return { color: "var(--color-float-pos)", fontWeight: 600 };
        if (floatValue !== null && floatValue !== undefined && floatValue <= 0)
          return { color: "var(--color-float-zero)", fontWeight: 600 };
        return { color: "var(--text-secondary)", fontWeight: 400 };
      }

      case "start_variance":
      case "finish_variance": {
        const baseline = baselineTaskMap?.get(task.task_uid);
        const vm = field === "start_variance"
          ? varianceMinutes(task.start_at, baseline?.baseline_start)
          : varianceMinutes(task.finish_at, baseline?.baseline_finish);
        if (vm === null) return { color: "var(--text-disabled)", fontWeight: 400 };
        if (vm > 0) return { color: "var(--color-critical)", fontWeight: 600 };
        if (vm < 0) return { color: "var(--color-float-pos)", fontWeight: 600 };
        return { color: "var(--text-secondary)", fontWeight: 400 };
      }

      case "is_long_lead":
      case "is_permit_inspection":
      case "weekend_work_override":
        return rawValue === "Yes"
          ? { color: "var(--color-warning, #F5A623)", fontWeight: 600 }
          : { color: "var(--text-disabled)", fontWeight: 400 };

      default:
        return { color: "var(--text-primary)", fontWeight: 400 };
    }
  }

  return (
    <div
      role="row"
      aria-selected={isSelected}
      onClick={onSelect}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        onSelect();
        onContextMenu(e.clientX, e.clientY);
      }}
      className={`flex w-full ${justChanged ? "scheduler-row-pulse" : ""}`}
      style={{
        height: ROW_HEIGHT,
        background: rowBg,
        borderBottom: "1px solid var(--grid-border-subtle)",
        position: "relative",
        cursor: "default",
        transition: "none",
      }}
      onMouseEnter={(e) => {
        if (!isSelected)
          e.currentTarget.style.background = "var(--bg-grid-hover)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = rowBg;
      }}
      data-task-uid={task.task_uid}
    >
      {/* Critical path — teal left edge (matches screenshot: teal bar on left of critical rows) */}
      {task.is_critical && !isSummary && (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            height: "100%",
            width: 3,
            background: "var(--color-critical)",
            zIndex: 1,
          }}
        />
      )}

      {/* Selected — teal left edge */}
      {isSelected && (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            height: "100%",
            width: 3,
            background: "var(--brand-teal)",
            zIndex: 2,
          }}
        />
      )}

      {/* ── Checkbox cell ── */}
      <div
        className="flex items-center justify-center shrink-0"
        style={{
          width: 32,
          minWidth: 32,
          borderRight: "1px solid var(--grid-border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="checkbox"
          checked={isChecked}
          {...(onToggleCheck
            ? { onChange: onToggleCheck }
            : { readOnly: true })}
          className="h-3.5 w-3.5 rounded cursor-pointer accent-[var(--brand-teal)]"
          style={{ accentColor: "var(--brand-teal)" }}
        />
      </div>

      {columns.map((col) => {
        const width = columnWidths[col.field] ?? col.width;
        const isEditing = editingField === col.field;
        const isNameCell = col.field === "name";
        const rawValue = getValue(col.field);
        const { color, fontWeight } = cellColor(col.field, rawValue);
        // Excel-style cell focus ring: only highlight when (a) the row
        // is selected AND (b) this column matches the workspace's
        // tracked focusedField. Drawn as an inset box-shadow so the
        // grid layout never shifts when focus moves.
        const isCellFocused = focusedField === col.field;

        return (
          <div
            key={col.field}
            role="gridcell"
            // `data-field` lets the workspace's keyboard-nav handler
            // toggle the cell-focus ring directly via classList without
            // a React re-render, which is critical for smooth Left/Right
            // arrow-key holds (~30 keydowns/sec).
            data-field={col.field}
            title={rawValue || undefined}
            // Cell focus ring is painted via a CSS class, NOT inline
            // style. The workspace's keyboard handler manipulates this
            // same class via DOM `classList` to suppress the ring during
            // a fast key hold — that only works if the React-driven
            // focus state ALSO uses the class (otherwise React's inline
            // style would win and the ring would stay stuck on the old
            // cell while the row backdrop slides).
            className={`flex min-w-0 items-center${
              isCellFocused && !isEditing ? " is-kbd-focused" : ""
            }`}
            style={{
              width,
              minWidth: width,
              borderRight: "1px solid var(--grid-border-subtle)",
              padding: isEditing ? 0 : "0 8px",
              justifyContent:
                col.align === "right"
                  ? "flex-end"
                  : col.align === "center"
                  ? "center"
                  : "flex-start",
              transition: "none",
            }}
            onClick={(e) => {
              // Single-click → focus this cell (Excel-like) AND select the row.
              // The row's parent onClick still runs because we don't stop
              // propagation here — that's deliberate.
              if (onFocusCell) onFocusCell(col.field);
            }}
            onDoubleClick={(e) => {
              if (col.editable && !isEditing) {
                e.stopPropagation();
                if (onFocusCell) onFocusCell(col.field);
                onStartEdit(col.field);
              }
            }}
          >
            {/* ── Editing state ── */}
            {isEditing && col.editable && col.editor ? (
              <CellEditor
                initialValue={rawValue}
                seedKey={editingSeedKey}
                editor={col.editor}
                align={col.align}
                hoursPerDay={hoursPerDay}
                onCommit={(v) => onCommitEdit(col.field, v)}
                onCancel={onCancelEdit}
              />

            /* ── Name cell with expand/collapse ── */
            ) : isNameCell ? (
              <div
                className="flex h-full min-w-0 w-full items-center gap-1"
                style={{ paddingLeft: task.outline_level * INDENT_PX }}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleExpand();
                    }}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors"
                    style={{ background: "transparent" }}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background = "rgba(45,189,182,0.15)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                    aria-label={isExpanded ? "Collapse" : "Expand"}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" style={{ color: "var(--brand-teal)" }} />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" style={{ color: "var(--text-tertiary)" }} />
                    )}
                  </button>
                ) : isMilestone ? (
                  <Diamond
                    className="h-3 w-3 shrink-0"
                    style={{ fill: "var(--color-milestone)", color: "var(--color-milestone)" }}
                    aria-label="Milestone"
                  />
                ) : (
                  <div className="h-5 w-5 shrink-0" />
                )}
                {task.is_permit_inspection && (
                  <span
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                    style={{
                      background: "rgba(245, 158, 11, 0.14)",
                      color: "var(--color-warning, #ECC94B)",
                    }}
                    title="Inspection task"
                    aria-label="Inspection task"
                  >
                    <Search className="h-2.5 w-2.5" strokeWidth={2.5} />
                  </span>
                )}
                <span
                  className="min-w-0 truncate"
                  style={{ color, fontWeight, fontSize: 13 }}
                  title={displayTaskName(task) || undefined}
                >
                  {rawValue ? (
                    <>
                      {displayTaskName(task)}
                      {/* FEATURE: show the rolled-up duration next to the
                          parent / summary task name (the row that has an
                          expand/collapse "dropdown" chevron). MS Project /
                          Primavera convention. The value is rendered as a
                          quiet badge so it doesn't compete with the name
                          itself. Leaf rows still rely on the dedicated
                          Duration column. */}
                      {isSummary && (
                        <span
                          className="ml-1.5 inline-flex shrink-0 items-center rounded px-1.5 py-px text-[10px] font-semibold tabular-nums"
                          style={{
                            background: "var(--bg-grid-alt)",
                            color: "var(--text-tertiary)",
                            border: "1px solid var(--grid-border-subtle)",
                          }}
                          title="Rolled-up duration"
                        >
                          {formatDuration(task.duration_minutes, hoursPerDay)}
                        </span>
                      )}
                    </>
                  ) : (
                    <span style={{ fontStyle: "italic", color: "var(--text-disabled)" }}>
                      (untitled)
                    </span>
                  )}
                </span>
              </div>

            /* ── Status badge ── */
            ) : col.field === "status" ? (
              <span
                className={`truncate rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${getProgressStatus(task).className}`}
                title={getProgressStatus(task).description}
              >
                {rawValue}
              </span>

            /* ── Regular cell ── */
            ) : (
              <span
                className="min-w-0 truncate"
                style={{
                  color,
                  fontWeight,
                  fontSize: 13,
                  fontVariantNumeric:
                    col.field === "display_id" ||
                    col.field === "duration" ||
                    col.field === "total_float" ||
                    col.field === "free_float" ||
                    col.field === "percent_complete"
                      ? "tabular-nums"
                      : undefined,
                }}
                title={rawValue || undefined}
              >
                {rawValue}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export const GridRow = memo(GridRowInner, (prev, next) => {
  return (
    prev.task === next.task &&
    prev.isSelected === next.isSelected &&
    prev.isChecked === next.isChecked &&
    prev.isExpanded === next.isExpanded &&
    prev.editingField === next.editingField &&
    prev.editingSeedKey === next.editingSeedKey &&
    prev.focusedField === next.focusedField &&
    prev.hasChildren === next.hasChildren &&
    prev.columnWidths === next.columnWidths &&
    prev.columns === next.columns &&
    prev.baselineTaskMap === next.baselineTaskMap &&
    prev.dependencies === next.dependencies
  );
});

/* ── Helpers ─────────────────────────────────────────────── */
function varianceMinutes(
  current: string | null | undefined,
  baseline: string | null | undefined
): number | null {
  if (!current || !baseline) return null;
  const c = new Date(current).getTime();
  const b = new Date(baseline).getTime();
  if (Number.isNaN(c) || Number.isNaN(b)) return null;
  return Math.round((c - b) / 60000);
}

function formatVariance(
  current: string | null | undefined,
  baseline: string | null | undefined,
  hoursPerDay: number
): string {
  const m = varianceMinutes(current, baseline);
  if (m === null) return "";
  if (m === 0) return "0d";
  return `${m > 0 ? "+" : "-"}${formatDuration(Math.abs(m), hoursPerDay)}`;
}

function formatSuccessorsForTask(
  taskUid: string,
  dependencies: Dependency[],
  taskMap: Map<string, Task>
): string {
  return dependencies
    .filter((d) => d.predecessor_task_uid === taskUid)
    .sort((a, b) => {
      const aT = taskMap.get(a.successor_task_uid);
      const bT = taskMap.get(b.successor_task_uid);
      return (aT?.display_id ?? 0) - (bT?.display_id ?? 0);
    })
    .map((d) => {
      const t = taskMap.get(d.successor_task_uid);
      if (!t) return "";
      const lagText = formatLagSuffix(d.lag_value, d.lag_unit);
      return `${t.display_id}${d.link_type}${lagText}`;
    })
    .filter(Boolean)
    .join(", ");
}

function formatRelationshipSummary(taskUid: string, dependencies: Dependency[]): string {
  const preds = dependencies.filter((d) => d.successor_task_uid === taskUid).length;
  const succs = dependencies.filter((d) => d.predecessor_task_uid === taskUid).length;
  return `${preds} pred / ${succs} succ`;
}
