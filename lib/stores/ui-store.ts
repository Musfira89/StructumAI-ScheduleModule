import { create } from "zustand";
import type { TimescaleLevel } from "@/types";

interface UIState {
  // Selection
  selectedTaskUid: string | null;
  /** Multi-selected task UIDs (checkbox / shift-click selection). Stored as
   * an array so callers can use `.length` / `.includes()` easily. The Set
   * mirror below is kept in sync for code paths that prefer O(1) lookup. */
  selectedTaskUids: string[];
  checkedTaskUids: Set<string>;
  editingCell: { taskUid: string; field: string } | null;

  // Layout
  splitPosition: number; // percentage 0-100 for grid/gantt split
  detailsPanelOpen: boolean;

  // Gantt
  timescale: TimescaleLevel;
  showCriticalPath: boolean;
  showCriticalOnly: boolean;
  showTodayLine: boolean;
  ganttScrollLeft: number;

  // Scroll sync
  scrollTop: number;

  /**
   * Set of task_uids that are currently COLLAPSED.
   * Default state = all summaries expanded (not in this set).
   * Only tasks the user has explicitly collapsed are in this set.
   */
  collapsedTasks: Set<string>;

  // Undo/redo
  undoStack: UndoEntry[];
  redoStack: UndoEntry[];

  // Save status
  saveStatus: "saved" | "saving" | "unsaved" | "error";

  /** Task UIDs whose dates were just updated by a recalc — used by
   *  the grid to briefly pulse their row so the user sees what moved. */
  recentlyChangedUids: Set<string>;

  // ── Actions ──────────────────────────────────────────
  selectTask: (uid: string | null) => void;
  toggleCheckTask: (uid: string) => void;
  checkTasks: (uids: string[]) => void;
  uncheckAllTasks: () => void;
  /** Alias of `toggleCheckTask` — toggles multi-selection. */
  toggleTaskSelection: (uid: string) => void;
  /** Alias of `uncheckAllTasks` — clears the multi-selection. */
  clearSelectedTasks: () => void;
  startEditing: (taskUid: string, field: string) => void;
  stopEditing: () => void;
  setSplitPosition: (pos: number) => void;
  toggleDetailsPanel: () => void;
  setTimescale: (level: TimescaleLevel) => void;
  toggleCriticalPath: () => void;
  toggleCriticalOnly: () => void;
  toggleTodayLine: () => void;
  setGanttScrollLeft: (left: number) => void;
  setScrollTop: (top: number) => void;
  /** Toggle the expand/collapse state of a summary task */
  toggleExpand: (taskUid: string) => void;
  /** Returns true if the task is currently expanded (default state) */
  isExpanded: (taskUid: string) => boolean;
  /** Returns true if the task is currently collapsed */
  isCollapsed: (taskUid: string) => boolean;
  pushUndo: (entry: UndoEntry) => void;
  undo: () => UndoEntry | undefined;
  redo: () => UndoEntry | undefined;
  setSaveStatus: (status: UIState["saveStatus"]) => void;
  /** Mark a batch of tasks as "just changed" so the grid pulses
   *  their row. The flag auto-clears after ~1.2s — no caller-side
   *  cleanup needed. */
  markRecentlyChanged: (uids: string[]) => void;
}

export interface UndoEntry {
  type: string;
  description: string;
  before: unknown;
  after: unknown;
}

export const useUIStore = create<UIState>((set, get) => ({
  selectedTaskUid: null,
  selectedTaskUids: [],
  checkedTaskUids: new Set<string>(),
  editingCell: null,
  splitPosition: 45,
  detailsPanelOpen: false,
  timescale: "week",
  showCriticalPath: true,
  showCriticalOnly: false,
  showTodayLine: true,
  ganttScrollLeft: 0,
  scrollTop: 0,
  collapsedTasks: new Set<string>(),
  undoStack: [],
  redoStack: [],
  saveStatus: "saved",
  recentlyChangedUids: new Set<string>(),

  selectTask: (uid) => set({ selectedTaskUid: uid }),
  toggleCheckTask: (uid) => {
    const checked = new Set(get().checkedTaskUids);
    if (checked.has(uid)) checked.delete(uid);
    else checked.add(uid);
    set({
      checkedTaskUids: checked,
      selectedTaskUids: Array.from(checked),
    });
  },
  checkTasks: (uids) => {
    const checked = new Set(get().checkedTaskUids);
    for (const uid of uids) checked.add(uid);
    set({
      checkedTaskUids: checked,
      selectedTaskUids: Array.from(checked),
    });
  },
  uncheckAllTasks: () =>
    set({ checkedTaskUids: new Set<string>(), selectedTaskUids: [] }),
  // Aliases — keep "selection" naming working alongside "checked" naming.
  toggleTaskSelection: (uid) => get().toggleCheckTask(uid),
  clearSelectedTasks: () => get().uncheckAllTasks(),
  startEditing: (taskUid, field) => set({ editingCell: { taskUid, field } }),
  stopEditing: () => set({ editingCell: null }),
  setSplitPosition: (pos) => set({ splitPosition: Math.max(20, Math.min(80, pos)) }),
  toggleDetailsPanel: () => set((s) => ({ detailsPanelOpen: !s.detailsPanelOpen })),
  setTimescale: (level) => set({ timescale: level }),
  toggleCriticalPath: () => set((s) => ({ showCriticalPath: !s.showCriticalPath })),
  toggleCriticalOnly: () => set((s) => ({ showCriticalOnly: !s.showCriticalOnly })),
  toggleTodayLine: () => set((s) => ({ showTodayLine: !s.showTodayLine })),
  setGanttScrollLeft: (left) => set({ ganttScrollLeft: left }),
  setScrollTop: (top) => set({ scrollTop: top }),

  toggleExpand: (taskUid) => {
    const collapsed = new Set(get().collapsedTasks);
    if (collapsed.has(taskUid)) {
      collapsed.delete(taskUid);
    } else {
      collapsed.add(taskUid);
    }
    set({ collapsedTasks: collapsed });
  },

  isExpanded: (taskUid) => !get().collapsedTasks.has(taskUid),
  isCollapsed: (taskUid) => get().collapsedTasks.has(taskUid),

  pushUndo: (entry) => {
    const undoStack = [...get().undoStack, entry].slice(-50);
    set({ undoStack, redoStack: [] });
  },

  undo: () => {
    let entry: UndoEntry | undefined;
    set((s) => {
      const stack = [...s.undoStack];
      entry = stack.pop();
      if (!entry) return s;
      return {
        undoStack: stack,
        redoStack: [...s.redoStack, entry],
      };
    });
    return entry;
  },

  redo: () => {
    let entry: UndoEntry | undefined;
    set((s) => {
      const stack = [...s.redoStack];
      entry = stack.pop();
      if (!entry) return s;
      return {
        redoStack: stack,
        undoStack: [...s.undoStack, entry],
      };
    });
    return entry;
  },

  setSaveStatus: (status) => set({ saveStatus: status }),

  markRecentlyChanged: (uids) => {
    if (uids.length === 0) return;
    const next = new Set(get().recentlyChangedUids);
    for (const uid of uids) next.add(uid);
    set({ recentlyChangedUids: next });
    // Auto-clear after the pulse animation completes (~1.2s).
    setTimeout(() => {
      const current = new Set(get().recentlyChangedUids);
      let mutated = false;
      for (const uid of uids) {
        if (current.delete(uid)) mutated = true;
      }
      if (mutated) set({ recentlyChangedUids: current });
    }, 1300);
  },
}));
