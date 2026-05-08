"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import type { Calendar, CalendarCreate, CalendarUpdate } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

function invalidateProjectSchedulerQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string
) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["calendars", projectId] }),
    queryClient.invalidateQueries({ queryKey: ["schedules", projectId] }),
    queryClient.invalidateQueries({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        typeof query.queryKey[0] === "string" &&
        ["schedule", "tasks", "dependencies", "baseline", "views"].includes(
          query.queryKey[0]
        ) &&
        query.queryKey[1] === projectId,
    }),
    queryClient.invalidateQueries({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        query.queryKey[0] === "schedule-bootstrap" &&
        query.queryKey[1] === projectId,
    }),
  ]);
}

function patchBootstrapCalendars(
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
  updater: (calendars: Calendar[]) => Calendar[]
) {
  queryClient.setQueriesData(
    {
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        query.queryKey[0] === "schedule-bootstrap" &&
        query.queryKey[1] === projectId,
    },
    (current: any) =>
      current
        ? {
            ...current,
            calendars: updater(Array.isArray(current.calendars) ? current.calendars : []),
          }
        : current
  );
}

export function useCalendars(projectId: string) {
  return useQuery({
    queryKey: ["calendars", projectId],
    queryFn: async () => {
      const response = await api.get<Envelope<{ calendars: Calendar[] }>>(
        `/api/v1/projects/${projectId}/calendars`
      );
      return response.data.data.calendars;
    },
    staleTime: 10 * 60 * 1000,
  });
}

export function useCreateCalendar(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CalendarCreate) => {
      const response = await api.post<Envelope<{ calendar: Calendar }>>(
        `/api/v1/projects/${projectId}/calendars`,
        input
      );
      return response.data.data.calendar;
    },
    onSuccess: (calendar) => {
      queryClient.setQueryData<Calendar[]>(["calendars", projectId], (current = []) => [...current, calendar]);
      patchBootstrapCalendars(queryClient, projectId, (current) => [...current, calendar]);
      toast.success("Calendar created");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to create calendar");
    },
  });
}

export function useUpdateCalendar(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ calendarId, patch }: { calendarId: string; patch: CalendarUpdate }) => {
      const response = await api.patch<Envelope<{ calendar: Calendar }>>(
        `/api/v1/projects/${projectId}/calendars/${calendarId}`,
        patch
      );
      return response.data.data.calendar;
    },
    onSuccess: (calendar) => {
      queryClient.setQueryData<Calendar[]>(["calendars", projectId], (current = []) =>
        current.map((entry) => (entry.id === calendar.id ? calendar : entry))
      );
      patchBootstrapCalendars(queryClient, projectId, (current) =>
        current.map((entry) => (entry.id === calendar.id ? calendar : entry))
      );
      void invalidateProjectSchedulerQueries(queryClient, projectId);
      toast.success("Calendar updated");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to update calendar");
    },
  });
}

export function useDeleteCalendar(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (calendarId: string) => {
      await api.delete(`/api/v1/projects/${projectId}/calendars/${calendarId}`);
      return calendarId;
    },
    onSuccess: (calendarId) => {
      queryClient.setQueryData<Calendar[]>(["calendars", projectId], (current = []) =>
        current.filter((entry) => entry.id !== calendarId)
      );
      patchBootstrapCalendars(queryClient, projectId, (current) =>
        current.filter((entry) => entry.id !== calendarId)
      );
      void invalidateProjectSchedulerQueries(queryClient, projectId);
      toast.success("Calendar deleted");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to delete calendar");
    },
  });
}
