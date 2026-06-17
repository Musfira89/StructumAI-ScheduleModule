"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api-client";
import type { Schedule, ScheduleTemplate } from "@/types";

interface Envelope<T> {
  data: T;
  error: { message: string; code?: string } | null;
  message: string;
}

// ── List templates ────────────────────────────────────────────

export function useTemplates(projectId: string) {
  return useQuery({
    queryKey: ["templates", projectId],
    queryFn: async () => {
      const response = await api.get<
        Envelope<{ templates: ScheduleTemplate[] }>
      >(`/api/v1/projects/${projectId}/templates`);
      return response.data.data.templates;
    },
    staleTime: 10 * 60 * 1000, // templates don't change often
  });
}

// ── Get single template ───────────────────────────────────────

export function useTemplate(projectId: string, templateId: string | null) {
  return useQuery({
    queryKey: ["template", projectId, templateId],
    queryFn: async () => {
      if (!templateId) return null;
      const response = await api.get<
        Envelope<{ template: ScheduleTemplate }>
      >(`/api/v1/projects/${projectId}/templates/${templateId}`);
      return response.data.data.template;
    },
    enabled: !!templateId,
  });
}

// ── Save schedule as template ─────────────────────────────────

export function useSaveAsTemplate(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      schedule_id: string;
      name: string;
      description?: string;
      category?: string;
    }) => {
      const response = await api.post<
        Envelope<{ template: ScheduleTemplate }>
      >(`/api/v1/projects/${projectId}/templates`, input);
      return response.data.data.template;
    },
    onMutate: () => {
      toast.loading("Saving template...", { id: "template-save" });
    },
    onSuccess: (template) => {
      toast.dismiss("template-save");
      queryClient.setQueryData<ScheduleTemplate[]>(
        ["templates", projectId],
        (current = []) => [...current, template]
      );
      toast.success(`Template "${template.name}" saved`);
    },
    onError: (error: any) => {
      toast.dismiss("template-save");
      toast.error(error?.response?.data?.message ?? "Failed to save template");
    },
  });
}

// ── Delete template ───────────────────────────────────────────

export function useDeleteTemplate(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (templateId: string) => {
      await api.delete(`/api/v1/projects/${projectId}/templates/${templateId}`);
      return templateId;
    },
    onMutate: () => {
      toast.loading("Deleting template...", { id: "template-delete" });
    },
    onSuccess: (templateId) => {
      toast.dismiss("template-delete");
      queryClient.setQueryData<ScheduleTemplate[]>(
        ["templates", projectId],
        (current = []) => current.filter((t) => t.id !== templateId)
      );
      toast.success("Template deleted");
    },
    onError: (error: any) => {
      toast.dismiss("template-delete");
      toast.error(error?.response?.data?.message ?? "Failed to delete template");
    },
  });
}

// ── Apply template (create new schedule from template) ────────

export function useApplyTemplate(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      templateId: string;
      name: string;
      project_start_date: string;
      timezone?: string;
    }) => {
      const { templateId, ...body } = input;
      const response = await api.post<
        Envelope<{
          schedule: Schedule;
          task_count: number;
          dependency_count: number;
        }>
      >(`/api/v1/projects/${projectId}/templates/${templateId}/apply`, body);
      return response.data.data;
    },
    onMutate: () => {
      toast.loading("Creating schedule from template...", { id: "template-apply" });
    },
    onSuccess: (data) => {
      toast.dismiss("template-apply");
      // Ensure list updates immediately even if the schedules query is inactive.
      queryClient.setQueryData<Schedule[]>(
        ["schedules", projectId],
        (current = []) => {
          const exists = current.some((s) => s.id === data.schedule.id);
          return exists ? current : [data.schedule, ...current];
        }
      );
      queryClient.invalidateQueries({
        queryKey: ["schedules", projectId],
        refetchType: "all",
      });
      toast.success(
        `Created "${data.schedule.name}" with ${data.task_count} tasks`
      );
    },
    onError: (error: any) => {
      toast.dismiss("template-apply");
      toast.error(error?.response?.data?.message ?? "Failed to apply template");
    },
  });
}
