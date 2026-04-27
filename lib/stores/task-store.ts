import { create } from "zustand";
import type { Task, TaskNode } from "@/types";

const INDENT_PX = 20;

interface TaskState {
  tasks: Task[];
  taskMap: Map<string, Task>;
  hierarchy: TaskNode[];
  loading: boolean;

  // ── Actions ──────────────────────────────────────────
  setTasks: (tasks: Task[]) => void;
  addTask: (task: Task) => void;
  upsertTask: (task: Task) => void;
  updateTask: (uid: string, patch: Partial<Task>) => void;
  updateManyTasks: (updates: Array<Partial<Task> & Pick<Task, "task_uid">>) => void;
  applyTaskPatches: (patches: Array<Partial<Task> & { task_uid: string }>) => void;
  deleteTask: (uid: string) => void;
  removeTasks: (uids: string[]) => void;
  setLoading: (loading: boolean) => void;
}

export const useTaskStore = create<TaskState>((set, get) => ({
  tasks: [],
  taskMap: new Map(),
  hierarchy: [],
  loading: false,

  setTasks: (tasks) => {
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  addTask: (task) => {
    const tasks = [...get().tasks, task];
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  upsertTask: (task) => {
    const existing = get().tasks;
    const idx = existing.findIndex((t) => t.task_uid === task.task_uid);
    const tasks = idx >= 0
      ? existing.map((t) => (t.task_uid === task.task_uid ? task : t))
      : [...existing, task];
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  updateTask: (uid, patch) => {
    const tasks = get().tasks.map((t) =>
      t.task_uid === uid ? { ...t, ...patch } : t
    );
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  updateManyTasks: (updates) => {
    const patchMap = new Map(updates.map((u) => [u.task_uid, u]));
    const tasks = get().tasks.map((t) => {
      const patch = patchMap.get(t.task_uid);
      return patch ? { ...t, ...patch } : t;
    });
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  applyTaskPatches: (patches) => {
    if (!patches?.length) return;
    const patchMap = new Map(patches.map((p) => [p.task_uid, p]));
    const tasks = get().tasks.map((t) => {
      const patch = patchMap.get(t.task_uid);
      return patch ? { ...t, ...patch } : t;
    });
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  deleteTask: (uid) => {
    const tasks = get().tasks.filter((t) => t.task_uid !== uid);
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  removeTasks: (uids) => {
    const uidSet = new Set(uids);
    const tasks = get().tasks.filter((t) => !uidSet.has(t.task_uid));
    const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
    set({ tasks, taskMap, hierarchy: buildHierarchy(tasks) });
  },

  setLoading: (loading) => set({ loading }),
}));

// ── Hierarchy builder ──────────────────────────────────────────

function buildHierarchy(tasks: Task[]): TaskNode[] {
  // Sort by sort_order first
  const sorted = [...tasks]
    .filter((t) => !t.archived_at)
    .sort((a, b) => a.sort_order - b.sort_order);

  const nodeMap = new Map<string, TaskNode>();
  const roots: TaskNode[] = [];

  // Create nodes
  for (const task of sorted) {
    nodeMap.set(task.task_uid, {
      ...task,
      children: [],
      expanded: true, // default expanded
      depth_px: task.outline_level * INDENT_PX,
    });
  }

  // Build tree
  for (const task of sorted) {
    const node = nodeMap.get(task.task_uid)!;
    if (task.parent_id && nodeMap.has(task.parent_id)) {
      nodeMap.get(task.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}
