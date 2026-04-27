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
    onError: (error: any) => {
      toast.dismiss("schedule-delete");
      toast.error(error?.response?.data?.message ?? "Failed to delete schedule");
    },
  });
}
