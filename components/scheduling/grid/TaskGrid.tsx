"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Task, Dependency } from "@/types";
import { useTaskStore } from "@/lib/stores/task-store";
import { useDependencyStore } from "@/lib/stores/dependency-store";
import { useUIStore } from "@/lib/stores/ui-store";
import {
  useUpdateTask,
  useUpdatePredecessors,
  useCreateTask,
  useDeleteTask,
  useDeleteTasks,
} from "@/hooks/useTasks";
import { Trash2, Diamond, ClipboardList } from "lucide-react";
import { GridHeader } from "./GridHeader";
import { GridRow } from "./GridRow";
import { GRID_COLUMNS, ROW_HEIGHT, HEADER_HEIGHT, type ColumnField } from "./columns";
import { parseDuration, parseGridDate } from "@/lib/grid-helpers";

const CHECKBOX_WIDTH = 32;

interface TaskGridProps {
  projectId: string;
  scheduleId: string;
  hoursPerDay?: number;
}

interface FlatRow {
  task: Task;
  hasChildren: boolean;
  isVisible: boolean;
}

export function TaskGrid({ projectId, scheduleId, hoursPerDay = 8 }: TaskGridProps) {
  const tasks = useTaskStore((s) => s.tasks);
  const taskMap = useTaskStore((s) => s.taskMap);
  const dependencies = useDependencyStore((s) => s.dependencies);
  const selectedTaskUid = useUIStore((s) => s.selectedTaskUid);
  const selectTask = useUIStore((s) => s.selectTask);
  const collapsedTasks = useUIStore((s) => s.collapsedTasks);
  const toggleExpand = useUIStore((s) => s.toggleExpand);
  const checkedTaskUids = useUIStore((s) => s.checkedTaskUids);
  const toggleCheckTask = useUIStore((s) => s.toggleCheckTask);
  const checkTasks = useUIStore((s) => s.checkTasks);
  const uncheckAllTasks = useUIStore((s) => s.uncheckAllTasks);

  const updateTaskMutation = useUpdateTask(projectId, scheduleId);
  const updatePredsMutation = useUpdatePredecessors(projectId, scheduleId);
  const createTaskMutation = useCreateTask(projectId, scheduleId);
  const deleteTaskMutation = useDeleteTask(projectId, scheduleId);
  const deleteTasksMutation = useDeleteTasks(projectId, scheduleId);

  /* ── Bulk delete state ── */
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const checkedCount = checkedTaskUids.size;
  const checkedMilestoneActive =
    checkedCount > 0 &&
    Array.from(checkedTaskUids).every((uid) => Boolean(taskMap.get(uid)?.is_milestone));

  /* ── Column widths ── */
  const [columnWidths, setColumnWidths] = useState<Record<ColumnField, number>>(() => {
    const map = {} as Record<ColumnField, number>;
    for (const c of GRID_COLUMNS) map[c.field] = c.width;
    return map;
  });

  const resizeColumn = useCallback((field: ColumnField, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [field]: width }));
  }, []);

  /* ── Editing state ── */
  const [editing, setEditing] = useState<{ taskUid: string; field: ColumnField } | null>(null);

  /* ── Flatten hierarchy ── */
  const flatRows: FlatRow[] = useMemo(() => {
    const sorted = [...tasks]
      .filter((t) => !t.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);

    const childrenMap = new Map<string, Task[]>();
    for (const t of sorted) {
      if (t.parent_id) {
        const list = childrenMap.get(t.parent_id) ?? [];
        list.push(t);
        childrenMap.set(t.parent_id, list);
      }
    }

    const isVisibleTask = (task: Task): boolean => {
      if (!task.parent_id) return true;
      let current: Task | undefined = taskMap.get(task.parent_id);
      while (current) {
        if (collapsedTasks.has(current.task_uid)) return false;
        current = current.parent_id ? taskMap.get(current.parent_id) : undefined;
      }
      return true;
    };

    const result: FlatRow[] = [];
    for (const task of sorted) {
      if (!isVisibleTask(task)) continue;
      const children = childrenMap.get(task.task_uid) ?? [];
      result.push({ task, hasChildren: children.length > 0, isVisible: true });
    }
    return result;
  }, [tasks, taskMap, collapsedTasks]);

  /* ── Virtualization ── */
  const scrollParentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  /* ── Total width ── */
  const totalWidth = useMemo(
    () => CHECKBOX_WIDTH + GRID_COLUMNS.reduce((sum, c) => sum + (columnWidths[c.field] ?? c.width), 0),
    [columnWidths]
  );

  /* ── Commit edit ── */
  const commitEdit = useCallback(
    (taskUid: string, field: ColumnField, rawValue: string) => {
      setEditing(null);
      switch (field) {
        case "name": {
          updateTaskMutation.mutate({ taskUid, patch: { name: rawValue.trim() } });
          break;
        }
        case "duration": {
          const { minutes, error } = parseDuration(rawValue, hoursPerDay);
          if (error || minutes === null) return;
          updateTaskMutation.mutate({ taskUid, patch: { duration_minutes: minutes } });
          break;
        }
        case "start": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          updateTaskMutation.mutate({
            taskUid,
            patch: {
              start_at: date ? date.toISOString() : null,
              constraint_type: date ? "SNET" : "ASAP",
              constraint_date: date ? date.toISOString() : null,
            },
          });
          break;
        }
        case "finish": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          updateTaskMutation.mutate({
            taskUid,
            patch: { finish_at: date ? date.toISOString() : null },
          });
          break;
        }
        case "predecessors": {
          updatePredsMutation.mutate({ taskUid, predecessors: rawValue });
          break;
        }
        case "percent_complete": {
          const n = Number(rawValue.replace("%", ""));
          if (isNaN(n)) return;
          updateTaskMutation.mutate({
            taskUid,
            patch: { percent_complete: Math.max(0, Math.min(100, n)) },
          });
          break;
        }
      }
    },
    [updateTaskMutation, updatePredsMutation, hoursPerDay]
  );

  /* ── Keyboard navigation ── */
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (editing) return;
      if ((e.target as HTMLElement)?.dataset?.editing === "true") return;

      const selectedIdx = selectedTaskUid
        ? flatRows.findIndex((r) => r.task.task_uid === selectedTaskUid)
        : -1;

      if (e.key === "Tab" && selectedTaskUid) {
        e.preventDefault();
        handleIndentOutdent(selectedTaskUid, !e.shiftKey);
        return;
      }

      if (e.key === "Delete" && selectedTaskUid && e.metaKey) {
        e.preventDefault();
        deleteTaskMutation.mutate(selectedTaskUid);
        return;
      }

      if (e.key === "ArrowDown" && flatRows.length > 0) {
        e.preventDefault();
        const next = selectedIdx < 0 ? 0 : Math.min(flatRows.length - 1, selectedIdx + 1);
        selectTask(flatRows[next].task.task_uid);
        virtualizer.scrollToIndex(next, { align: "auto" });
      } else if (e.key === "ArrowUp" && flatRows.length > 0) {
        e.preventDefault();
        const prev = selectedIdx < 0 ? 0 : Math.max(0, selectedIdx - 1);
        selectTask(flatRows[prev].task.task_uid);
        virtualizer.scrollToIndex(prev, { align: "auto" });
      } else if (e.key === "Enter" && selectedTaskUid) {
        e.preventDefault();
        setEditing({ taskUid: selectedTaskUid, field: "name" });
      } else if (e.key === "Escape") {
        selectTask(null);
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flatRows, selectedTaskUid, editing, virtualizer, selectTask, deleteTaskMutation]);

  /* ── Indent / Outdent ── */
  const handleIndentOutdent = useCallback(
    (taskUid: string, indent: boolean) => {
      const task = taskMap.get(taskUid);
      if (!task) return;

      if (indent) {
        const siblings = [...tasks]
          .filter((t) => t.parent_id === task.parent_id && !t.archived_at)
          .sort((a, b) => a.sort_order - b.sort_order);
        const idx = siblings.findIndex((t) => t.task_uid === taskUid);
        if (idx <= 0) return;
        const newParent = siblings[idx - 1];
        updateTaskMutation.mutate({ taskUid, patch: { parent_id: newParent.task_uid } });
      } else {
        if (!task.parent_id) return;
        const parent = taskMap.get(task.parent_id);
        if (!parent) return;
        updateTaskMutation.mutate({
          taskUid,
          patch: { parent_id: parent.parent_id ?? null },
        });
      }
    },
    [taskMap, tasks, updateTaskMutation]
  );

  /* ── Render ── */
  return (
    <div
      className="flex h-full flex-col"
      style={{
        width: totalWidth + 2,
        background: "var(--bg-grid)",
      }}
    >
      {/* ── Bulk action floating bar (shown when tasks are checked) ── */}
      {checkedCount > 0 && (
        <div
          className="flex h-9 items-center gap-1.5 px-3 overflow-x-auto"
          style={{
            background: "var(--bg-panel)",
            borderBottom: "1px solid var(--border-default)",
          }}
        >
          <span className="text-xs font-semibold shrink-0 pr-1" style={{ color: "var(--text-primary)" }}>
            {checkedCount} task{checkedCount > 1 ? "s" : ""}
          </span>

          {/* Divider */}
          <div className="h-4 w-px shrink-0" style={{ background: "var(--border-default)" }} />

          {/* Set Milestone */}
          <button
            type="button"
            onClick={() => {
              const uids = Array.from(checkedTaskUids);
              uids.forEach((uid) => {
                const task = taskMap.get(uid);
                if (!task) return;
                updateTaskMutation.mutate({
                  taskUid: uid,
                  patch: checkedMilestoneActive
                    ? {
                        is_milestone: false,
                        ...(task.duration_minutes <= 0
                          ? { duration_minutes: Math.max(60, hoursPerDay * 60) }
                          : {}),
                      }
                    : { is_milestone: true, duration_minutes: 0 },
                });
              });
              uncheckAllTasks();
            }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium shrink-0 transition-colors"
            style={{ color: "var(--text-secondary)", background: "rgba(255,255,255,0.04)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "rgba(45,189,182,0.10)";
              e.currentTarget.style.color = "var(--brand-teal)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "rgba(255,255,255,0.04)";
              e.currentTarget.style.color = "var(--text-secondary)";
            }}
            title={checkedMilestoneActive ? "Clear milestone from selected tasks" : "Set selected tasks as milestones"}
          >
            <Diamond className="h-3 w-3" />
            {checkedMilestoneActive ? "Clear Milestone" : "Set Milestone"}
          </button>

          {/* Set Inspection */}
          <button
            type="button"
            onClick={() => {
              const uids = Array.from(checkedTaskUids);
              uids.forEach((uid) =>
                updateTaskMutation.mutate({ taskUid: uid, patch: { is_permit_inspection: true } })
              );
              uncheckAllTasks();
            }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium shrink-0 transition-colors"
            style={{ color: "var(--text-secondary)", background: "rgba(255,255,255,0.04)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "rgba(99,179,237,0.10)";
              e.currentTarget.style.color = "#63B3ED";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "rgba(255,255,255,0.04)";
              e.currentTarget.style.color = "var(--text-secondary)";
            }}
            title="Set selected tasks as permit inspections"
          >
            <ClipboardList className="h-3 w-3" />
            Set Inspection
          </button>

          {/* Divider */}
          <div className="h-4 w-px shrink-0" style={{ background: "var(--border-default)" }} />

          {/* Delete */}
          <button
            type="button"
            onClick={() => setShowBulkDeleteConfirm(true)}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold shrink-0 transition-colors"
            style={{ background: "rgba(245,101,101,0.10)", color: "var(--color-error)" }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(245,101,101,0.20)")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(245,101,101,0.10)")}
          >
            <Trash2 className="h-3 w-3" />
            Delete
          </button>

          {/* Spacer */}
          <div className="flex-1" />

          {/* Clear selection */}
          <button
            type="button"
            onClick={uncheckAllTasks}
            className="text-xs shrink-0 transition-colors"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "var(--text-primary)")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "var(--text-tertiary)")}
          >
            ✕ Clear
          </button>
        </div>
      )}

      {/* ── Bulk delete confirmation dialog ── */}
      {showBulkDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setShowBulkDeleteConfirm(false)}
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
                  Delete {checkedCount} task{checkedCount > 1 ? "s" : ""}
                </div>
                <div className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                  This action cannot be undone
                </div>
              </div>
            </div>
            <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
              Are you sure you want to delete the selected task{checkedCount > 1 ? "s" : ""}?
              All subtasks and dependencies will also be removed.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowBulkDeleteConfirm(false)}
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
                onClick={() => {
                  const uids = Array.from(checkedTaskUids);
                  setShowBulkDeleteConfirm(false);
                  uncheckAllTasks();
                  if (uids.length === 1) {
                    deleteTaskMutation.mutate(uids[0]);
                  } else {
                    deleteTasksMutation.mutate(uids);
                  }
                }}
                className="h-9 px-4 rounded-lg text-sm font-semibold transition-colors"
                style={{ background: "var(--color-error)", color: "#fff" }}
                onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.9")}
                onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <GridHeader
        columnWidths={columnWidths}
        onResize={resizeColumn}
        allChecked={flatRows.length > 0 && flatRows.every((r) => checkedTaskUids.has(r.task.task_uid))}
        someChecked={flatRows.some((r) => checkedTaskUids.has(r.task.task_uid))}
        onToggleAllChecked={() => {
          const allChecked = flatRows.every((r) => checkedTaskUids.has(r.task.task_uid));
          if (allChecked) {
            uncheckAllTasks();
          } else {
            checkTasks(flatRows.map((r) => r.task.task_uid));
          }
        }}
      />

      {/* Virtualized rows */}
      <div
        ref={scrollParentRef}
        className="flex-1 overflow-auto"
        style={{ height: `calc(100% - ${HEADER_HEIGHT}px)` }}
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualizer.getVirtualItems().map((vRow) => {
            const row = flatRows[vRow.index];
            if (!row) return null;
            const isRowSelected = selectedTaskUid === row.task.task_uid;
            const isRowExpanded = !collapsedTasks.has(row.task.task_uid);

            return (
              <div
                key={row.task.task_uid}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${vRow.size}px`,
                  transform: `translateY(${vRow.start}px)`,
                }}
              >
                <GridRow
                  task={row.task}
                  tasks={tasks}
                  dependencies={dependencies}
                  taskMap={taskMap}
                  isSelected={isRowSelected}
                  isChecked={checkedTaskUids.has(row.task.task_uid)}
                  hasChildren={row.hasChildren}
                  isExpanded={isRowExpanded}
                  editingField={
                    editing?.taskUid === row.task.task_uid ? editing.field : null
                  }
                  columnWidths={columnWidths}
                  onSelect={() => selectTask(row.task.task_uid)}
                  onToggleCheck={() => toggleCheckTask(row.task.task_uid)}
                  onToggleExpand={() => toggleExpand(row.task.task_uid)}
                  onStartEdit={(field) =>
                    setEditing({ taskUid: row.task.task_uid, field })
                  }
                  onCommitEdit={(field, value) =>
                    commitEdit(row.task.task_uid, field, value)
                  }
                  onCancelEdit={() => setEditing(null)}
                  hoursPerDay={hoursPerDay}
                />
              </div>
            );
          })}
        </div>

        {/* Empty state */}
        {flatRows.length === 0 && (
          <div
            className="flex h-64 items-center justify-center text-sm"
            style={{ color: "var(--text-tertiary)" }}
          >
            No tasks yet. Use the toolbar to add one.
          </div>
        )}
      </div>
    </div>
  );
}
