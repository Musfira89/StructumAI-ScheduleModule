"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import type { Schedule, ScheduleCreate } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

export function useSchedules(projectId: string) {
  return useQuery({
    queryKey: ["schedules", projectId],
    queryFn: async () => {
      const response = await api.get<Envelope<{ schedules: Schedule[] }>>(
        `/projects/${projectId}/schedules`
      );
      return response.data.data.schedules;
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreateSchedule(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ScheduleCreate) => {
      const response = await api.post<Envelope<{ schedule: Schedule }>>(
        `/projects/${projectId}/schedules`,
        input
      );
      return response.data.data.schedule;
    },
    onMutate: () => {
      toast.loading("Creating schedule...", { id: "schedule-create" });
    },
    onSuccess: (schedule) => {
      toast.dismiss("schedule-create");
      queryClient.setQueryData<Schedule[]>(["schedules", projectId], (current = []) => [schedule, ...current]);
      toast.success("Schedule created");
    },
    onError: (error: any) => {
      toast.dismiss("schedule-create");
      toast.error(error?.response?.data?.message ?? "Failed to create schedule");
    },
  });
}

export function useDeleteSchedule(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scheduleId: string) => {
      await api.delete(`/projects/${projectId}/schedules/${scheduleId}`);
      return scheduleId;
    },
    onMutate: () => {
      toast.loading("Deleting schedule...", { id: "schedule-delete" });
    },
    onSuccess: (scheduleId) => {
      toast.dismiss("schedule-delete");
      queryClient.setQueryData<Schedule[]>(["schedules", projectId], (current = []) =>
        current.filter((schedule) => schedule.id !== scheduleId)
      );
      toast.success("Schedule deleted");
    },
    onError: (error: any, scheduleId) => {
      toast.dismiss("schedule-delete");
      // A 404 here means the row in the list is a ghost — the API can't
      // find it anymore. Evict it from the list cache and refetch so
      // the UI reflects reality, and tell the user without making it
      // sound like *they* did something wrong.
      const status = error?.response?.status;
      if (status === 404) {
        queryClient.setQueryData<Schedule[]>(
          ["schedules", projectId],
          (current = []) => current.filter((s) => s.id !== scheduleId)
        );
        queryClient.invalidateQueries({ queryKey: ["schedules", projectId] });
        toast.error("That schedule no longer exists. Refreshed the list.");
        return;
      }
      toast.error(error?.response?.data?.message ?? "Failed to delete schedule");
    },
  });
}
