"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import api from "@/lib/api-client";
import { useDependencyStore } from "@/lib/stores/dependency-store";
import { useTaskStore } from "@/lib/stores/task-store";
import { useUIStore } from "@/lib/stores/ui-store";
import type { Dependency, Task, TaskCreate, TaskUpdate } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

type TaskPatch = Partial<Task> & { task_uid: string };
const TASK_RECALC_TOAST_PREFIX = "task-recalc";
const SCHEDULING_PATCH_KEYS: Array<keyof TaskUpdate> = [
  "duration_minutes",
  "start_at",
  "finish_at",
  "constraint_type",
  "constraint_date",
  "calendar_id",
  "parent_id",
  "weekend_work_override",
  "sat_work_override",
  "sun_work_override",
  "actual_start",
  "actual_finish",
  "remaining_minutes",
  "percent_complete",
];

function shouldShowRecalcToast(patch: TaskUpdate) {
  return SCHEDULING_PATCH_KEYS.some((key) =>
    Object.prototype.hasOwnProperty.call(patch, key)
  );
}

function applyTaskPatches(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  scheduleId: string,
  patches?: TaskPatch[]
) {
  if (!patches?.length) return;
  useTaskStore.getState().applyTaskPatches(patches);
  queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
    current.map((task) => {
      const patch = patches.find((entry) => entry.task_uid === task.task_uid);
      return patch ? { ...task, ...patch } : task;
    })
  );
}

function setDependenciesCache(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  scheduleId: string,
  dependencies?: Dependency[]
) {
  if (!dependencies) return;
  useDependencyStore.getState().setDependencies(dependencies);
  queryClient.setQueryData(["dependencies", projectId, scheduleId], dependencies);
}

function setBootstrapTasksCache(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  scheduleId: string,
  tasks?: Task[]
) {
  if (!tasks) return;
  queryClient.setQueriesData(
    { queryKey: ["schedule-bootstrap", projectId, scheduleId] },
    (current: unknown) => {
      if (!current || typeof current !== "object") return current;
      return { ...(current as Record<string, unknown>), tasks };
    }
  );
}

export function useTasks(projectId: string, scheduleId: string) {
  const setTasks = useTaskStore((state) => state.setTasks);
  const query = useQuery({
    queryKey: ["tasks", projectId, scheduleId],
    queryFn: async () => {
      const response = await api.get<Envelope<{ tasks: Task[] }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks`
      );
      return response.data.data.tasks;
    },
  });

  useEffect(() => {
    if (query.data) setTasks(query.data);
  }, [query.data, setTasks]);

  return query;
}

export function useDependencies(projectId: string, scheduleId: string) {
  const setDependencies = useDependencyStore((state) => state.setDependencies);
  const query = useQuery({
    queryKey: ["dependencies", projectId, scheduleId],
    queryFn: async () => {
      const response = await api.get<Envelope<{ dependencies: Dependency[] }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/dependencies`
      );
      return response.data.data.dependencies;
    },
  });

  useEffect(() => {
    if (query.data) setDependencies(query.data);
  }, [query.data, setDependencies]);

  return query;
}

export function useCreateTask(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TaskCreate) => {
      const response = await api.post<
        Envelope<{ task: Task; tasks?: Task[]; patches?: TaskPatch[]; dependencies?: Dependency[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks`, input);
      return response.data.data;
    },
    onMutate: () => {
      toast.loading("Creating task...", { id: "task-create" });
    },
    onSuccess: (data) => {
      toast.dismiss("task-create");
      if (data.tasks?.length) {
        useTaskStore.getState().setTasks(data.tasks);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], data.tasks);
        setBootstrapTasksCache(queryClient, projectId, scheduleId, data.tasks);
      } else {
        useTaskStore.getState().upsertTask(data.task);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
          [...current.filter((task) => task.task_uid !== data.task.task_uid), data.task].sort(
            (a, b) => a.sort_order - b.sort_order
          )
        );
      }
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      setDependenciesCache(queryClient, projectId, scheduleId, data.dependencies);
      toast.success("Task created");
    },
    onError: (error: any) => {
      toast.dismiss("task-create");
      toast.error(error?.response?.data?.message ?? "Failed to create task");
    },
  });
}

export function useUpdateTask(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskUid, patch }: { taskUid: string; patch: TaskUpdate }) => {
      const response = await api.patch<
        Envelope<{ task: Task; tasks?: Task[]; patches?: TaskPatch[]; dependencies?: Dependency[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks/${taskUid}`, patch);
      return response.data.data;
    },
    onMutate: async ({
      taskUid,
      patch,
    }: {
      taskUid: string;
      patch: TaskUpdate;
    }) => {
      await queryClient.cancelQueries({ queryKey: ["tasks", projectId, scheduleId] });
      const showRecalcToast = shouldShowRecalcToast(patch);
      const recalcToastId = `${TASK_RECALC_TOAST_PREFIX}:${scheduleId}`;
      if (showRecalcToast) {
        toast.loading("Recalculating schedule...", {
          id: recalcToastId,
          description: "Dates and dependency logic are being refreshed.",
        });
      }

      const previousTasks =
        queryClient.getQueryData<Task[]>(["tasks", projectId, scheduleId]) ?? [];
      const previousTask =
        useTaskStore.getState().taskMap.get(taskUid) ??
        previousTasks.find((task) => task.task_uid === taskUid) ??
        null;

      const optimisticPatch = {
        ...patch,
        updated_at: new Date().toISOString(),
      } as Partial<Task>;

      if (previousTask) {
        useTaskStore.getState().updateTask(taskUid, optimisticPatch);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
          current.map((task) =>
            task.task_uid === taskUid ? { ...task, ...optimisticPatch } : task
          )
        );
      }

      return { previousTasks, previousTask, taskUid, recalcToastId, showRecalcToast };
    },
    onSuccess: (data, variables) => {
      toast.dismiss(`${TASK_RECALC_TOAST_PREFIX}:${scheduleId}`);
      if (data.tasks?.length) {
        useTaskStore.getState().setTasks(data.tasks);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], data.tasks);
        setBootstrapTasksCache(queryClient, projectId, scheduleId, data.tasks);
      } else {
        useTaskStore.getState().upsertTask(data.task);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
          current.map((task) => (task.task_uid === data.task.task_uid ? data.task : task))
        );
      }
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      setDependenciesCache(queryClient, projectId, scheduleId, data.dependencies);
      // Flash the rows whose dates the engine just moved so the user
      // can SEE what changed. Excludes the row the user typed in —
      // they already know that one changed. (~1.2s pulse, auto-clear.)
      if (data.patches?.length) {
        const otherUids = data.patches
          .map((p) => p.task_uid)
          .filter((uid) => uid !== variables.taskUid);
        if (otherUids.length > 0) {
          useUIStore.getState().markRecentlyChanged(otherUids);
        }
      }
      if (Object.prototype.hasOwnProperty.call(variables.patch, "parent_id")) {
        void queryClient.invalidateQueries({ queryKey: ["tasks", projectId, scheduleId] });
        void queryClient.invalidateQueries({
          queryKey: ["schedule-bootstrap", projectId, scheduleId],
        });
      }
    },
    onError: (
      error: any,
      _variables,
      context?: {
        previousTasks: Task[];
        previousTask: Task | null;
        taskUid: string;
        recalcToastId?: string;
        showRecalcToast?: boolean;
      }
    ) => {
      toast.dismiss(`${TASK_RECALC_TOAST_PREFIX}:${scheduleId}`);
      if (context?.previousTasks?.length) {
        queryClient.setQueryData<Task[]>(
          ["tasks", projectId, scheduleId],
          context.previousTasks
        );
        useTaskStore.getState().setTasks(context.previousTasks);
      } else if (context?.previousTask) {
        useTaskStore.getState().upsertTask(context.previousTask);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
          current.map((task) =>
            task.task_uid === context.taskUid ? context.previousTask! : task
          )
        );
      }
      toast.error(error?.response?.data?.message ?? "Failed to update task");
    },
  });
}

export function useBulkMoveTasks(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      moves: { task_uid: string; start_at: string }[]
    ) => {
      const response = await api.patch<
        Envelope<{
          tasks: Task[];
          moved_task_uids: string[];
          patches?: TaskPatch[];
          dependencies?: Dependency[];
        }>
      >(`/projects/${projectId}/schedules/${scheduleId}/tasks`, {
        action: "bulk_move",
        moves,
      });
      return response.data.data;
    },
    onMutate: async (moves) => {
      await queryClient.cancelQueries({ queryKey: ["tasks", projectId, scheduleId] });
      const previousTasks =
        queryClient.getQueryData<Task[]>(["tasks", projectId, scheduleId]) ?? [];

      toast.loading(`Moving ${moves.length} task${moves.length === 1 ? "" : "s"}...`, {
        id: "bulk-task-move",
        description: "Recalculating successors and summary rollups once.",
      });

      const movesByUid = new Map(moves.map((move) => [move.task_uid, move]));
      const optimisticTasks = previousTasks.map((task) => {
        const move = movesByUid.get(task.task_uid);
        if (!move || !task.start_at) return task;
        const deltaMs =
          new Date(move.start_at).getTime() - new Date(task.start_at).getTime();
        return {
          ...task,
          start_at: move.start_at,
          finish_at: task.finish_at
            ? new Date(new Date(task.finish_at).getTime() + deltaMs).toISOString()
            : task.finish_at,
          constraint_type: "SNET",
          constraint_date: move.start_at,
          updated_at: new Date().toISOString(),
        } as Task;
      });

      useTaskStore.getState().setTasks(optimisticTasks);
      queryClient.setQueryData<Task[]>(
        ["tasks", projectId, scheduleId],
        optimisticTasks
      );

      return { previousTasks };
    },
    onSuccess: (data) => {
      toast.dismiss("bulk-task-move");
      useTaskStore.getState().setTasks(data.tasks);
      queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], data.tasks);
      setBootstrapTasksCache(queryClient, projectId, scheduleId, data.tasks);
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      setDependenciesCache(queryClient, projectId, scheduleId, data.dependencies);
      toast.success(`Moved ${data.moved_task_uids.length} task${data.moved_task_uids.length === 1 ? "" : "s"}`);
    },
    onError: (
      error: any,
      _moves,
      context?: { previousTasks: Task[] }
    ) => {
      toast.dismiss("bulk-task-move");
      if (context?.previousTasks?.length) {
        useTaskStore.getState().setTasks(context.previousTasks);
        queryClient.setQueryData<Task[]>(
          ["tasks", projectId, scheduleId],
          context.previousTasks
        );
      }
      toast.error(error?.response?.data?.message ?? "Failed to move selected tasks");
    },
  });
}

export function useDeleteTask(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskUid: string) => {
      const response = await api.delete<
        Envelope<{ deleted_task_uids: string[]; tasks?: Task[]; patches?: TaskPatch[]; dependencies?: Dependency[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks/${taskUid}`);
      return response.data.data;
    },
    onMutate: async () => {
      // Cancel any in-flight fetches so they don't overwrite the delete result
      await queryClient.cancelQueries({ queryKey: ["tasks", projectId, scheduleId] });
      await queryClient.cancelQueries({ queryKey: ["dependencies", projectId, scheduleId] });
      toast.loading("Deleting task...", { id: "task-delete" });
    },
    onSuccess: (data) => {
      toast.dismiss("task-delete");
      if (data.tasks) {
        useTaskStore.getState().setTasks(data.tasks);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], data.tasks);
        setBootstrapTasksCache(queryClient, projectId, scheduleId, data.tasks);
      } else {
        useTaskStore.getState().removeTasks(data.deleted_task_uids);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
          current.filter((task) => !data.deleted_task_uids.includes(task.task_uid))
        );
      }
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      setDependenciesCache(queryClient, projectId, scheduleId, data.dependencies);
      toast.success("Task deleted");
    },
    onError: (error: any) => {
      toast.dismiss("task-delete");
      // 404 → the row is stale (task/schedule gone on the server). Refresh
      // the bootstrap so the grid reconciles instead of stranding a phantom row.
      const status = error?.response?.status;
      if (status === 404) {
        queryClient.invalidateQueries({
          queryKey: ["schedule-bootstrap", projectId, scheduleId],
        });
        toast.error("That task no longer exists. Refreshed the schedule.");
        return;
      }
      toast.error(error?.response?.data?.message ?? "Failed to delete task");
    },
    onSettled: () => {
      // Always sync from server after delete to confirm state is consistent
      queryClient.invalidateQueries({ queryKey: ["tasks", projectId, scheduleId] });
      queryClient.invalidateQueries({ queryKey: ["dependencies", projectId, scheduleId] });
    },
  });
}

export function useDeleteTasks(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskUids: string[]) => {
      const response = await api.delete<
        Envelope<{ deleted_task_uids: string[]; tasks?: Task[]; patches?: TaskPatch[]; dependencies?: Dependency[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks`, {
        data: { task_uids: taskUids },
      });
      return response.data.data;
    },
    onMutate: async () => {
      // Cancel any in-flight fetches so they don't overwrite the delete result
      await queryClient.cancelQueries({ queryKey: ["tasks", projectId, scheduleId] });
      await queryClient.cancelQueries({ queryKey: ["dependencies", projectId, scheduleId] });
      toast.loading("Deleting tasks...", { id: "tasks-delete" });
    },
    onSuccess: (data) => {
      toast.dismiss("tasks-delete");
      if (data.tasks) {
        useTaskStore.getState().setTasks(data.tasks);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], data.tasks);
        setBootstrapTasksCache(queryClient, projectId, scheduleId, data.tasks);
      } else {
        useTaskStore.getState().removeTasks(data.deleted_task_uids);
        queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], (current = []) =>
          current.filter((task) => !data.deleted_task_uids.includes(task.task_uid))
        );
      }
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      setDependenciesCache(queryClient, projectId, scheduleId, data.dependencies);
      toast.success("Tasks deleted");
    },
    onError: (error: any) => {
      toast.dismiss("tasks-delete");
      // A 404 means the server couldn't find the schedule or any of the
      // selected tasks — i.e. the rows on screen are stale (the schedule
      // state changed underneath us). Force a fresh bootstrap so the grid
      // reconciles with reality instead of leaving phantom rows behind,
      // and tell the user plainly rather than implying the delete failed.
      const status = error?.response?.status;
      if (status === 404) {
        queryClient.invalidateQueries({
          queryKey: ["schedule-bootstrap", projectId, scheduleId],
        });
        toast.error("Those tasks no longer exist. Refreshed the schedule.");
        return;
      }
      toast.error(error?.response?.data?.message ?? "Failed to delete tasks");
    },
    onSettled: () => {
      // Always sync from server after bulk delete to confirm state is consistent
      queryClient.invalidateQueries({ queryKey: ["tasks", projectId, scheduleId] });
      queryClient.invalidateQueries({ queryKey: ["dependencies", projectId, scheduleId] });
    },
  });
}

export function useUpdatePredecessors(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      taskUid,
      predecessors,
    }: {
      taskUid: string;
      predecessors: string;
    }) => {
      // The API route at .../tasks/[taskUid]/predecessors only exposes
      // PATCH. Calling POST hit Next.js's default 405/404 handler and
      // surfaced as "Failed to update predecessors" in the UI.
      const response = await api.patch<
        Envelope<{
          patches?: TaskPatch[];
          dependencies: Dependency[];
          created: Dependency[];
          updated: Dependency[];
          deleted: string[];
          affected_task_uids: string[];
        }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks/${taskUid}/predecessors`, {
        predecessors,
      });
      return response.data.data;
    },
    onSuccess: (data) => {
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      setDependenciesCache(queryClient, projectId, scheduleId, data.dependencies);
    },
    onError: (error: any) => {
      const message =
        error?.response?.data?.message ?? "Failed to update predecessors";
      toast.error("Could not save predecessors", {
        description: message,
      });
    },
  });
}

export function useRecalculateSchedule(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await api.post<
        Envelope<{ patches?: { task_uid: string; [k: string]: unknown }[]; affected_task_uids: string[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/recalculate`);
      return response.data.data;
    },
    onSuccess: (data) => {
      if (data.patches?.length) {
        const patchArray = data.patches as Array<{ task_uid: string } & Record<string, unknown>>;
        useTaskStore.getState().applyTaskPatches(
          patchArray.map((p) => ({ ...p, task_uid: p.task_uid }))
        );
        queryClient.setQueryData<import("@/types").Task[]>(
          ["tasks", projectId, scheduleId],
          (current = []) =>
            current.map((task) => {
              const patch = patchArray.find((p) => p.task_uid === task.task_uid);
              return patch ? { ...task, ...patch } : task;
            })
        );
      }
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Recalculation failed");
    },
  });
}

export function useReorderTasksByDate(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await api.patch<Envelope<{ tasks: Task[] }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/tasks`,
        { action: "reorder_by_date" }
      );
      return response.data.data;
    },
    onMutate: () => {
      toast.loading("Sorting tasks by start date...", { id: "reorder-by-date" });
    },
    onSuccess: (data) => {
      toast.dismiss("reorder-by-date");
      useTaskStore.getState().setTasks(data.tasks);
      queryClient.setQueryData<Task[]>(["tasks", projectId, scheduleId], data.tasks);
      setBootstrapTasksCache(queryClient, projectId, scheduleId, data.tasks);
      toast.success("Tasks sorted by start date");
    },
    onError: (error: any) => {
      toast.dismiss("reorder-by-date");
      toast.error(error?.response?.data?.message ?? "Failed to sort tasks");
    },
  });
}
