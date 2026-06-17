"use client";

import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import api from "@/lib/api-client";
import { useDependencyStore } from "@/lib/stores/dependency-store";
import { useScheduleStore } from "@/lib/stores/schedule-store";
import { useTaskStore } from "@/lib/stores/task-store";
import type { Calendar, Dependency, Schedule, Task } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

interface SchedulePayload {
  schedule: Schedule;
}

interface ScheduleBootstrapPayload {
  schedule: Schedule;
  tasks: Task[];
  dependencies: Dependency[];
  calendars: Calendar[];
}

function applyPatchesToCache(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  scheduleId: string,
  patches?: (Partial<Task> & { task_uid: string })[]
) {
  if (!patches?.length) return;
  useTaskStore.getState().applyTaskPatches(patches);
  queryClient.setQueryData<Task[]>(
    ["tasks", projectId, scheduleId],
    (current = []) =>
      current.map((task) => {
        const patch = patches.find((entry) => entry.task_uid === task.task_uid);
        return patch ? { ...task, ...patch } : task;
      })
  );
}

async function fetchScheduleBootstrap(
  projectId: string,
  scheduleId: string
): Promise<ScheduleBootstrapPayload> {
  const response = await api.get<Envelope<ScheduleBootstrapPayload>>(
    `/api/v1/projects/${projectId}/schedules/${scheduleId}/bootstrap`
  );
  return response.data.data;
}

function primeScheduleCaches(
  queryClient: QueryClient,
  projectId: string,
  scheduleId: string,
  payload: ScheduleBootstrapPayload
) {
  useScheduleStore.getState().setSchedule(payload.schedule);
  useTaskStore.getState().setTasks(payload.tasks);
  useDependencyStore.getState().setDependencies(payload.dependencies);
  queryClient.setQueryData(["schedule", projectId, scheduleId], payload.schedule);
  queryClient.setQueryData(["tasks", projectId, scheduleId], payload.tasks);
  queryClient.setQueryData(
    ["dependencies", projectId, scheduleId],
    payload.dependencies
  );
  queryClient.setQueryData(["calendars", projectId], payload.calendars);
}

export function useSchedule(projectId: string, scheduleId: string) {
  const setSchedule = useScheduleStore((state) => state.setSchedule);

  const query = useQuery({
    queryKey: ["schedule", projectId, scheduleId],
    queryFn: async () => {
      const response = await api.get<Envelope<SchedulePayload>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}`
      );
      return response.data.data.schedule;
    },
    retry: (count, error: any) => {
      // Don't retry 404s — the schedule genuinely doesn't exist
      if (error?.response?.status === 404) return false;
      return count < 2;
    },
  });

  useEffect(() => {
    if (query.data) {
      setSchedule(query.data);
    }
  }, [query.data, setSchedule]);

  return query;
}

export function useScheduleBootstrap(
  projectId: string,
  scheduleId: string,
  refreshToken?: string
) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["schedule-bootstrap", projectId, scheduleId, refreshToken ?? ""],
    queryFn: async () => {
      const payload = await fetchScheduleBootstrap(projectId, scheduleId);
      primeScheduleCaches(queryClient, projectId, scheduleId, payload);
      return payload;
    },
    // Always revalidate the workspace on mount. The bootstrap payload
    // (schedule + tasks + deps) is persisted to sessionStorage, so without
    // this a hydrated cache can render tasks for a schedule state that no
    // longer exists in the DB. Acting on those phantom tasks (e.g. bulk
    // delete) then 404s because the server can't find the schedule/tasks.
    // The persisted cache still paints instantly; this just verifies it.
    staleTime: 0,
    refetchOnMount: "always",
    retry: (count, error: any) => {
      if (error?.response?.status === 404) return false;
      return count < 2;
    },
  });

  useEffect(() => {
    if (query.data) {
      primeScheduleCaches(queryClient, projectId, scheduleId, query.data);
    }
  }, [projectId, query.data, queryClient, scheduleId]);

  return query;
}

export async function prefetchScheduleBootstrap(
  queryClient: QueryClient,
  projectId: string,
  scheduleId: string
) {
  await queryClient.prefetchQuery({
    queryKey: ["schedule-bootstrap", projectId, scheduleId],
    queryFn: async () => {
      const payload = await fetchScheduleBootstrap(projectId, scheduleId);
      primeScheduleCaches(queryClient, projectId, scheduleId, payload);
      return payload;
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useUpdateSchedule(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  const patchSchedule = useScheduleStore((state) => state.updateSchedule);

  return useMutation({
    mutationFn: async (patch: Partial<Schedule>) => {
      const response = await api.patch<Envelope<{ schedule: Schedule; patches?: (Partial<Task> & { task_uid: string })[] }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}`,
        patch
      );
      return response.data.data;
    },
    onSuccess: (data) => {
      patchSchedule(data.schedule);
      queryClient.setQueryData(["schedule", projectId, scheduleId], data.schedule);
      queryClient.setQueryData(
        ["schedule-bootstrap", projectId, scheduleId],
        (current: ScheduleBootstrapPayload | undefined) =>
          current ? { ...current, schedule: data.schedule } : current
      );
      queryClient.setQueryData<Schedule[]>(
        ["schedules", projectId],
        (current = []) =>
          current.map((schedule) =>
            schedule.id === data.schedule.id ? data.schedule : schedule
          )
      );
      applyPatchesToCache(queryClient, projectId, scheduleId, data.patches);
      toast.success("Schedule updated");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to update schedule");
    },
  });
}
