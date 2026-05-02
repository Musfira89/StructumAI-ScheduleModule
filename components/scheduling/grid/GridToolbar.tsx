"use client";

// ═══════════════════════════════════════════════════════════════
// GRID TOOLBAR — Add task, indent/outdent, delete
//
// Clean, professional toolbar matching MS Project aesthetics.
// Shows mutation/recalc status with a subtle indicator.
// ═══════════════════════════════════════════════════════════════

import { Plus, IndentIncrease, IndentDecrease, Trash2, Loader2 } from "lucide-react";
import { useTaskStore } from "@/lib/stores/task-store";
import { useUIStore } from "@/lib/stores/ui-store";
import { useCreateTask, useUpdateTask, useDeleteTask } from "@/hooks/useTasks";

interface GridToolbarProps {
  projectId: string;
  scheduleId: string;
}

export function GridToolbar({ projectId, scheduleId }: GridToolbarProps) {
  const taskMap = useTaskStore((s) => s.taskMap);
  const tasks = useTaskStore((s) => s.tasks);
  const selectedTaskUid = useUIStore((s) => s.selectedTaskUid);

  const createMutation = useCreateTask(projectId, scheduleId);
  const updateMutation = useUpdateTask(projectId, scheduleId);
  const deleteMutation = useDeleteTask(projectId, scheduleId);

  const isRecalculating =
    createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const handleAdd = () => {
    const insertAfter = selectedTaskUid ?? undefined;
    const selectedTask = selectedTaskUid ? taskMap.get(selectedTaskUid) : null;

    createMutation.mutate({
      name: "New Task",
      parent_id: selectedTask?.parent_id ?? null,
      insert_after: insertAfter,
    } as any);
  };

  const handleIndent = () => {
    if (!selectedTaskUid) return;
    const task = taskMap.get(selectedTaskUid);
    if (!task) return;

    const siblings = tasks
      .filter((t) => t.parent_id === task.parent_id && !t.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);
    const idx = siblings.findIndex((t) => t.task_uid === selectedTaskUid);
    if (idx <= 0) return;

    updateMutation.mutate({
      taskUid: selectedTaskUid,
      patch: { parent_id: siblings[idx - 1].task_uid },
    });
  };

  const handleOutdent = () => {
    if (!selectedTaskUid) return;
    const task = taskMap.get(selectedTaskUid);
    if (!task || !task.parent_id) return;
    const parent = taskMap.get(task.parent_id);
    if (!parent) return;

    updateMutation.mutate({
      taskUid: selectedTaskUid,
      patch: { parent_id: parent.parent_id ?? null },
    });
  };

  const handleDelete = () => {
    if (!selectedTaskUid) return;
    deleteMutation.mutate(selectedTaskUid);
  };

  const hasSelection = !!selectedTaskUid;

  return (
    <div
      className="flex h-9 items-center gap-0.5 px-2"
      style={{
        background: "var(--bg-grid-header)",
        borderBottom: "1px solid var(--border-subtle)",
      }}
    >
      <ToolbarButton onClick={handleAdd} icon={<Plus className="h-3.5 w-3.5" />} label="Add Task" accent />
      <Divider />
      <ToolbarButton
        onClick={handleIndent}
        disabled={!hasSelection}
        icon={<IndentIncrease className="h-3.5 w-3.5" />}
        label="Indent"
      />
      <ToolbarButton
        onClick={handleOutdent}
        disabled={!hasSelection}
        icon={<IndentDecrease className="h-3.5 w-3.5" />}
        label="Outdent"
      />
      <Divider />
      <ToolbarButton
        onClick={handleDelete}
        disabled={!hasSelection}
        icon={<Trash2 className="h-3.5 w-3.5" />}
        label="Delete"
        destructive
      />

      {/* Spacer */}
      <div className="flex-1" />

      {/* Recalc indicator */}
      {isRecalculating && (
        <div
          className="flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium"
          style={{ color: "var(--brand-teal)" }}
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          <span style={{ color: "var(--text-secondary)" }}>Calculating…</span>
        </div>
      )}
    </div>
  );
}

function ToolbarButton({
  onClick,
  icon,
  label,
  disabled,
  accent,
  destructive,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  accent?: boolean;
  destructive?: boolean;
}) {
  // Use inline CSS variables so the button respects both light and dark mode
  // without fighting Tailwind specificity or relying on bg-* class overrides.
  const base: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    padding: "2px 8px",
    borderRadius: "4px",
    fontSize: "12px",
    fontWeight: 500,
    border: "none",
    background: "transparent",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.45 : 1,
    transition: "background 80ms, color 80ms",
    color: disabled
      ? "var(--text-disabled)"
      : destructive
      ? "var(--text-secondary)"
      : accent
      ? "var(--brand-teal)"
      : "var(--text-secondary)",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      style={base}
      onMouseEnter={(e) => {
        if (disabled) return;
        const el = e.currentTarget;
        if (destructive) {
          el.style.background = "rgba(220,38,38,0.09)";
          el.style.color = "var(--color-error)";
        } else if (accent) {
          el.style.background = "rgba(45,189,182,0.10)";
        } else {
          el.style.background = "var(--bg-hover)";
          el.style.color = "var(--text-primary)";
        }
      }}
      onMouseLeave={(e) => {
        if (disabled) return;
        const el = e.currentTarget;
        el.style.background = "transparent";
        el.style.color = disabled
          ? "var(--text-disabled)"
          : destructive
          ? "var(--text-secondary)"
          : accent
          ? "var(--brand-teal)"
          : "var(--text-secondary)";
      }}
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function Divider() {
  return (
    <div
      className="mx-0.5 h-4 w-px"
      style={{ background: "var(--border-default)" }}
    />
  );
}
