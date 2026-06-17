"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import { useDependencyStore } from "@/lib/stores/dependency-store";
import { useTaskStore } from "@/lib/stores/task-store";
import type { Dependency, DependencyCreate, DependencyUpdate, Task } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

type TaskPatch = Partial<Task> & { task_uid: string };

function setDependencies(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  scheduleId: string,
  dependencies?: Dependency[]
) {
  if (!dependencies) return;
  useDependencyStore.getState().setDependencies(dependencies);
  queryClient.setQueryData(["dependencies", projectId, scheduleId], dependencies);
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

export function useCreateDependency(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: DependencyCreate) => {
      const response = await api.post<
        Envelope<{ dependency: Dependency; dependencies: Dependency[]; patches?: TaskPatch[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/dependencies`, input);
      return response.data.data;
    },
    onSuccess: (data) => {
      setDependencies(queryClient, projectId, scheduleId, data.dependencies);
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      toast.success("Dependency created");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to create dependency");
    },
  });
}

export function useUpdateDependency(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ depId, patch }: { depId: string; patch: DependencyUpdate }) => {
      const response = await api.patch<
        Envelope<{ dependency: Dependency; dependencies: Dependency[]; patches?: TaskPatch[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/dependencies/${depId}`, patch);
      return response.data.data;
    },
    onSuccess: (data) => {
      setDependencies(queryClient, projectId, scheduleId, data.dependencies);
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      toast.success("Dependency updated");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to update dependency");
    },
  });
}

export function useDeleteDependency(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (depId: string) => {
      const response = await api.delete<
        Envelope<{ dependencies: Dependency[]; patches?: TaskPatch[] }>
      >(`/api/v1/projects/${projectId}/schedules/${scheduleId}/dependencies/${depId}`);
      return response.data.data;
    },
    onSuccess: (data) => {
      setDependencies(queryClient, projectId, scheduleId, data.dependencies);
      applyTaskPatches(queryClient, projectId, scheduleId, data.patches);
      toast.success("Dependency deleted");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to delete dependency");
    },
  });
}
