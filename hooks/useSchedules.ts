"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import type { Schedule, ScheduleCreate, ScheduleUpdate } from "@/types";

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
        `/api/v1/projects/${projectId}/schedules`
      );
      return response.data.data.schedules;
    },
    // The schedule list is the entry point — it decides which schedules are
    // openable. The global default is refetchOnMount:false, which means a
    // list hydrated from sessionStorage can show "phantom" cards for
    // schedules that were deleted (or belong to a different DB state) since
    // the cache was written. Clicking those phantoms 404s on bootstrap.
    // Force a background revalidation on every mount so the persisted cache
    // still paints instantly, but ghosts are dropped within one round-trip.
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function useCreateSchedule(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ScheduleCreate) => {
      const response = await api.post<Envelope<{ schedule: Schedule }>>(
        `/api/v1/projects/${projectId}/schedules`,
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
      await api.delete(`/api/v1/projects/${projectId}/schedules/${scheduleId}`);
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

export function useRenameSchedule(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      scheduleId,
      patch,
    }: {
      scheduleId: string;
      patch: Pick<ScheduleUpdate, "name">;
    }) => {
      const response = await api.patch<Envelope<{ schedule: Schedule }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}`,
        patch
      );
      return response.data.data.schedule;
    },
    onMutate: () => {
      toast.loading("Renaming schedule...", { id: "schedule-rename" });
    },
    onSuccess: (updatedSchedule) => {
      toast.dismiss("schedule-rename");
      queryClient.setQueryData<Schedule[]>(
        ["schedules", projectId],
        (current = []) =>
          current.map((schedule) =>
            schedule.id === updatedSchedule.id ? updatedSchedule : schedule
          )
      );
      queryClient.setQueryData(
        ["schedule", projectId, updatedSchedule.id],
        updatedSchedule
      );
      toast.success("Schedule renamed");
    },
    onError: (error: any) => {
      toast.dismiss("schedule-rename");
      toast.error(error?.response?.data?.message ?? "Failed to rename schedule");
    },
  });
}

export function useDeleteAllSchedules(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await api.delete<
        Envelope<{ deleted_count: number; deleted_ids: string[] }>
      >(`/api/v1/projects/${projectId}/schedules?all=true`);
      return response.data.data;
    },
    onMutate: () => {
      toast.loading("Deleting all schedules...", { id: "schedule-delete-all" });
    },
    onSuccess: (result) => {
      toast.dismiss("schedule-delete-all");
      queryClient.setQueryData<Schedule[]>(["schedules", projectId], []);
      for (const scheduleId of result.deleted_ids ?? []) {
        queryClient.removeQueries({ queryKey: ["schedule", projectId, scheduleId] });
      }
      toast.success(
        result.deleted_count > 0
          ? `${result.deleted_count} schedules deleted`
          : "No schedules needed deleting"
      );
    },
    onError: (error: any) => {
      toast.dismiss("schedule-delete-all");
      toast.error(error?.response?.data?.message ?? "Failed to delete schedules");
    },
  });
}
