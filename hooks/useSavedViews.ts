"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import type { SavedView, SavedViewCreate, SavedViewUpdate } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

export function useSavedViews(projectId: string, scheduleId: string) {
  return useQuery({
    queryKey: ["saved-views", projectId, scheduleId],
    queryFn: async () => {
      const response = await api.get<Envelope<{ views: SavedView[] }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/views`
      );
      return response.data.data.views;
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreateSavedView(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SavedViewCreate) => {
      const response = await api.post<Envelope<{ view: SavedView }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/views`,
        input
      );
      return response.data.data.view;
    },
    onSuccess: (view) => {
      queryClient.setQueryData<SavedView[]>(["saved-views", projectId, scheduleId], (current = []) => [
        ...current,
        view,
      ]);
      toast.success("View saved");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to save view");
    },
  });
}

export function useUpdateSavedView(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ viewId, patch }: { viewId: string; patch: SavedViewUpdate }) => {
      const response = await api.patch<Envelope<{ view: SavedView }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/views/${viewId}`,
        patch
      );
      return response.data.data.view;
    },
    onSuccess: (view) => {
      queryClient.setQueryData<SavedView[]>(["saved-views", projectId, scheduleId], (current = []) =>
        current.map((entry) => (entry.id === view.id ? view : entry))
      );
    },
  });
}

export function useDeleteSavedView(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (viewId: string) => {
      await api.delete(`/api/v1/projects/${projectId}/schedules/${scheduleId}/views/${viewId}`);
      return viewId;
    },
    onSuccess: (viewId) => {
      queryClient.setQueryData<SavedView[]>(["saved-views", projectId, scheduleId], (current = []) =>
        current.filter((entry) => entry.id !== viewId)
      );
      toast.success("View deleted");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to delete view");
    },
  });
}
