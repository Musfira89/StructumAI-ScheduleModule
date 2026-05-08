"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import type { BaselineSnapshot } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

export function useBaseline(projectId: string, scheduleId: string) {
  return useQuery({
    queryKey: ["baseline", projectId, scheduleId],
    queryFn: async () => {
      const response = await api.get<Envelope<{ baseline: BaselineSnapshot | null }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/baseline`
      );
      return response.data.data.baseline;
    },
    staleTime: 10 * 60 * 1000,
  });
}

export function useSaveBaseline(projectId: string, scheduleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await api.post<Envelope<{ baseline: BaselineSnapshot }>>(
        `/api/v1/projects/${projectId}/schedules/${scheduleId}/baseline`
      );
      return response.data.data.baseline;
    },
    onSuccess: (baseline) => {
      queryClient.setQueryData(["baseline", projectId, scheduleId], baseline);
      toast.success("Baseline saved");
    },
    onError: (error: any) => {
      toast.error(error?.response?.data?.message ?? "Failed to save baseline");
    },
  });
}
