import { create } from "zustand";
import type { Dependency } from "@/types";

interface DependencyState {
  dependencies: Dependency[];
  predecessorMap: Map<string, Dependency[]>; // taskUid → its predecessors
  successorMap: Map<string, Dependency[]>;   // taskUid → its successors
  loading: boolean;

  setDependencies: (deps: Dependency[]) => void;
  addDependency: (dep: Dependency) => void;
  updateDependency: (id: string, patch: Partial<Dependency>) => void;
  deleteDependency: (id: string) => void;
  setLoading: (loading: boolean) => void;
}

export const useDependencyStore = create<DependencyState>((set, get) => ({
  dependencies: [],
  predecessorMap: new Map(),
  successorMap: new Map(),
  loading: false,

  setDependencies: (deps) => {
    set({
      dependencies: deps,
      ...buildMaps(deps),
    });
  },

  addDependency: (dep) => {
    const deps = [...get().dependencies, dep];
    set({ dependencies: deps, ...buildMaps(deps) });
  },

  updateDependency: (id, patch) => {
    const deps = get().dependencies.map((d) =>
      d.id === id ? { ...d, ...patch } : d
    );
    set({ dependencies: deps, ...buildMaps(deps) });
  },

  deleteDependency: (id) => {
    const deps = get().dependencies.filter((d) => d.id !== id);
    set({ dependencies: deps, ...buildMaps(deps) });
  },

  setLoading: (loading) => set({ loading }),
}));

function buildMaps(deps: Dependency[]) {
  const predecessorMap = new Map<string, Dependency[]>();
  const successorMap = new Map<string, Dependency[]>();

  for (const dep of deps) {
    // Predecessor map: for task X, which dependencies point TO X (X is the successor)
    const preds = predecessorMap.get(dep.successor_task_uid) ?? [];
    preds.push(dep);
    predecessorMap.set(dep.successor_task_uid, preds);

    // Successor map: for task X, which dependencies go FROM X (X is the predecessor)
    const succs = successorMap.get(dep.predecessor_task_uid) ?? [];
    succs.push(dep);
    successorMap.set(dep.predecessor_task_uid, succs);
  }

  return { predecessorMap, successorMap };
}