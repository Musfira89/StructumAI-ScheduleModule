import { mutateData, nowIso, readData } from "@/hooks";
import type { SavedView, SavedViewCreate, SavedViewUpdate } from "@/types";
import { v4 as uuidv4 } from "uuid";

export const viewsRepository = {
  async findBySchedule(tenantId: string, scheduleId: string): Promise<SavedView[]> {
    const data = await readData();
    return data.savedViews
      .filter((view) => view.tenant_id === tenantId && view.schedule_id === scheduleId)
      .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name));
  },

  async findById(tenantId: string, scheduleId: string, viewId: string): Promise<SavedView | null> {
    const data = await readData();
    return (
      data.savedViews.find(
        (view) => view.id === viewId && view.tenant_id === tenantId && view.schedule_id === scheduleId
      ) ?? null
    );
  },

  async create(tenantId: string, scheduleId: string, input: SavedViewCreate): Promise<SavedView> {
    return mutateData(async (data) => {
      const now = nowIso();
      const view: SavedView = {
        id: uuidv4(),
        schedule_id: scheduleId,
        tenant_id: tenantId,
        name: input.name,
        is_default: Boolean(input.is_default),
        columns: input.columns ?? [],
        filters: input.filters ?? [],
        sort_by: input.sort_by ?? null,
        group_by: input.group_by ?? null,
        timescale: input.timescale ?? "week",
        task_uids: input.task_uids ?? null,
        created_at: now,
        updated_at: now,
      };
      data.savedViews.push(view);
      return view;
    });
  },

  async update(viewId: string, patch: SavedViewUpdate): Promise<SavedView | null> {
    return mutateData(async (data) => {
      const view = data.savedViews.find((entry) => entry.id === viewId);
      if (!view) return null;
      if (patch.name !== undefined) view.name = patch.name;
      if (patch.is_default !== undefined) view.is_default = patch.is_default;
      if (patch.columns !== undefined) view.columns = patch.columns;
      if (patch.filters !== undefined) view.filters = patch.filters;
      if (patch.sort_by !== undefined) view.sort_by = patch.sort_by ?? null;
      if (patch.group_by !== undefined) view.group_by = patch.group_by ?? null;
      if (patch.timescale !== undefined) view.timescale = patch.timescale;
      if (patch.task_uids !== undefined) view.task_uids = patch.task_uids ?? null;
      view.updated_at = nowIso();
      return view;
    });
  },

  async remove(viewId: string): Promise<boolean> {
    return mutateData(async (data) => {
      const index = data.savedViews.findIndex((entry) => entry.id === viewId);
      if (index < 0) return false;
      data.savedViews.splice(index, 1);
      return true;
    });
  },
};
