import { getProjectById } from "@/hooks";
import { recalculateSchedule } from "@/services/recalc.service";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import type { ProjectRecord, ScheduleCreate, ScheduleUpdate } from "@/types";

export async function requireProject(projectId: string): Promise<ProjectRecord> {
  const project = await getProjectById(projectId);
  if (!project || project.archived_at) {
    throw new Error("Project not found");
  }
  return project;
}

export async function listSchedules(projectId: string) {
  const project = await requireProject(projectId);
  const schedules = await schedulesRepository.findByProject(project.tenant_id, projectId);
  return { project, schedules };
}

export async function getSchedule(projectId: string, scheduleId: string) {
  const project = await requireProject(projectId);
  const schedule = await schedulesRepository.findByProjectAndId(
    project.tenant_id,
    projectId,
    scheduleId
  );
  if (!schedule) throw new Error("Schedule not found");
  return { project, schedule };
}

export async function createSchedule(projectId: string, input: ScheduleCreate) {
  const project = await requireProject(projectId);
  let defaultCalendar = await calendarsRepository.findDefault(project.tenant_id, projectId);
  if (!defaultCalendar) {
    defaultCalendar = await calendarsRepository.createDefaultStandard(project.tenant_id, projectId);
  }
  const schedule = await schedulesRepository.create(project.tenant_id, projectId, {
    ...input,
    default_calendar_id: input.default_calendar_id ?? defaultCalendar.id,
  });
  return schedule;
}

export async function updateSchedule(projectId: string, scheduleId: string, patch: ScheduleUpdate) {
  const { project, schedule } = await getSchedule(projectId, scheduleId);
  const updated = await schedulesRepository.update(schedule.id, patch);
  if (!updated) throw new Error("Schedule not found");

  const shouldRecalc =
    patch.project_start_date !== undefined ||
    patch.default_calendar_id !== undefined ||
    patch.critical_threshold !== undefined;

  let recalc: Awaited<ReturnType<typeof recalculateSchedule>> | null = null;
  if (shouldRecalc && (await tasksRepository.findBySchedule(scheduleId)).length > 0) {
    recalc = await recalculateSchedule(scheduleId);
  }

  return { project, schedule: updated, recalc };
}

export async function deleteSchedule(projectId: string, scheduleId: string) {
  const { schedule } = await getSchedule(projectId, scheduleId);
  const removed = await schedulesRepository.archive(schedule.id);
  if (!removed) throw new Error("Schedule not found");
  return true;
}
