import { defaultWorkweek, mutateData, nowIso, readData } from "@/hooks";
import type { Calendar, CalendarCreate, CalendarUpdate } from "@/types";
import { v4 as uuidv4 } from "uuid";

export const calendarsRepository = {
  async findByProject(tenantId: string, projectId: string): Promise<Calendar[]> {
    const data = await readData();
    return data.calendars
      .filter(
        (calendar) =>
          calendar.tenant_id === tenantId &&
          calendar.project_id === projectId &&
          !calendar.archived_at
      )
      .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));
  },

  async findById(calendarId: string): Promise<Calendar | null> {
    const data = await readData();
    return data.calendars.find((calendar) => calendar.id === calendarId && !calendar.archived_at) ?? null;
  },

  async findByProjectAndId(
    tenantId: string,
    projectId: string,
    calendarId: string
  ): Promise<Calendar | null> {
    const data = await readData();
    return (
      data.calendars.find(
        (calendar) =>
          calendar.id === calendarId &&
          calendar.tenant_id === tenantId &&
          calendar.project_id === projectId &&
          !calendar.archived_at
      ) ?? null
    );
  },

  async findDefault(tenantId: string, projectId: string): Promise<Calendar | null> {
    const calendars = await this.findByProject(tenantId, projectId);
    return calendars.find((calendar) => calendar.is_default) ?? null;
  },

  async create(tenantId: string, projectId: string, input: CalendarCreate): Promise<Calendar> {
    return mutateData(async (data) => {
      const now = nowIso();
      if (input.is_default) {
        for (const calendar of data.calendars) {
          if (
            calendar.tenant_id === tenantId &&
            calendar.project_id === projectId &&
            !calendar.archived_at
          ) {
            calendar.is_default = false;
            calendar.updated_at = now;
          }
        }
      }
      const calendar: Calendar = {
        id: uuidv4(),
        tenant_id: tenantId,
        project_id: projectId,
        name: input.name.trim() || "Custom",
        is_default: Boolean(input.is_default),
        workweek: input.workweek ?? defaultWorkweek(),
        holidays: input.holidays ?? [],
        exceptions: input.exceptions ?? [],
        hours_per_day: input.hours_per_day ?? 8,
        timezone: input.timezone ?? "UTC",
        allow_weekend_work: input.allow_weekend_work ?? false,
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      data.calendars.push(calendar);
      return calendar;
    });
  },

  async update(calendarId: string, patch: CalendarUpdate): Promise<Calendar | null> {
    return mutateData(async (data) => {
      const calendar = data.calendars.find((entry) => entry.id === calendarId && !entry.archived_at);
      if (!calendar) return null;
      const now = nowIso();

      if (patch.is_default) {
        for (const entry of data.calendars) {
          if (
            entry.project_id === calendar.project_id &&
            entry.tenant_id === calendar.tenant_id &&
            !entry.archived_at
          ) {
            entry.is_default = false;
            entry.updated_at = now;
          }
        }
      }

      if (patch.name !== undefined) calendar.name = patch.name;
      if (patch.is_default !== undefined) calendar.is_default = patch.is_default;
      if (patch.workweek !== undefined) calendar.workweek = patch.workweek;
      if (patch.holidays !== undefined) calendar.holidays = patch.holidays;
      if (patch.exceptions !== undefined) calendar.exceptions = patch.exceptions;
      if (patch.hours_per_day !== undefined) calendar.hours_per_day = patch.hours_per_day;
      if (patch.timezone !== undefined) calendar.timezone = patch.timezone;
      if (patch.allow_weekend_work !== undefined) calendar.allow_weekend_work = patch.allow_weekend_work;
      calendar.updated_at = now;
      return calendar;
    });
  },

  async archive(calendarId: string): Promise<boolean> {
    return mutateData(async (data) => {
      const calendar = data.calendars.find((entry) => entry.id === calendarId && !entry.archived_at);
      if (!calendar) return false;
      calendar.archived_at = nowIso();
      calendar.updated_at = calendar.archived_at;
      return true;
    });
  },

  async createDefaultStandard(tenantId: string, projectId: string): Promise<Calendar> {
    return this.create(tenantId, projectId, {
      name: "Standard",
      is_default: true,
      workweek: defaultWorkweek(),
      hours_per_day: 8,
      timezone: "UTC",
    });
  },
};
