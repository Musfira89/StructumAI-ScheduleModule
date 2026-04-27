"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import api from "@/lib/api-client";
import { useScheduleStore } from "@/lib/stores/schedule-store";
import { useTaskStore } from "@/lib/stores/task-store";
import type { Schedule, Task } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

interface SchedulePayload {
  schedule: Schedule;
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

export function useSchedule(projectId: string, scheduleId: string) {
  const setSchedule = useScheduleStore((state) => state.setSchedule);

  const query = useQuery({
    queryKey: ["schedule", projectId, scheduleId],
    queryFn: async () => {
      const response = await api.get<Envelope<SchedulePayload>>(
        `/projects/${projectId}/schedules/${scheduleId}`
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

export function useUpdateSchedule(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  const patchSchedule = useScheduleStore((state) => state.updateSchedule);

  return useMutation({
    mutationFn: async (patch: Partial<Schedule>) => {
      const response = await api.patch<Envelope<{ schedule: Schedule; patches?: (Partial<Task> & { task_uid: string })[] }>>(
        `/projects/${projectId}/schedules/${scheduleId}`,
        patch
      );
      return response.data.data;
    },
    onSuccess: (data) => {
      patchSchedule(data.schedule);
      queryClient.setQueryData(["schedule", projectId, scheduleId], data.schedule);
      applyPatchesToCache(queryClient, projectId, scheduleId, data.patches);
      toast.success("Schedule updated");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to update schedule");
    },
  });
}
