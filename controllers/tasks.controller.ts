import type { NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  apiSuccess,
  apiCreated,
  apiError,
  apiNotFound,
  apiValidationError,
  apiUnprocessable,
  getRequestContext,
} from "@/lib/api-response";
import {
  bulkMoveTasksSchema,
  createTaskSchema,
  updateTaskSchema,
} from "@/lib/validation/schemas";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { dependenciesRepository } from "@/services/repositories/dependencies.repository";
import { schedulesRepository } from "@/services/repositories/schedules.repository";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { recalculateFromTask, recalculateSchedule } from "@/services/recalc.service";
import type { Task, TaskUpdate } from "@/types";

export const tasksController = {
  async list(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const tasks = await tasksRepository.findBySchedule(scheduleId);
      return apiSuccess({ tasks }, `Loaded ${tasks.length} tasks`);
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async create(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = createTaskSchema.parse(body);

      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const { displayId, sortOrder } = await tasksRepository.getNextIds(scheduleId);
      let outlineLevel = 0;

      if (data.parent_id) {
        const parent = await tasksRepository.findByUid(data.parent_id);
        if (!parent || parent.schedule_id !== scheduleId) return apiNotFound("Parent task");
        outlineLevel = parent.outline_level + 1;
      }

      let finalSortOrder = sortOrder;
      if (data.insert_after) {
        const after = await tasksRepository.findByUid(data.insert_after);
        if (after?.schedule_id === scheduleId) {
          const allTasks = await tasksRepository.findBySchedule(scheduleId);
          const afterIdx = allTasks.findIndex((t) => t.task_uid === data.insert_after);
          const next = allTasks[afterIdx + 1];
          finalSortOrder = next
            ? (after.sort_order + next.sort_order) / 2
            : after.sort_order + 1;
        }
      }

      const task = await tasksRepository.create(scheduleId, ctx.tenantId, projectId, {
        ...data,
        display_id: displayId,
        sort_order: finalSortOrder,
        outline_level: outlineLevel,
      });

      await tasksRepository.renumberDisplayIds(scheduleId);
      const freshTask = (await tasksRepository.findByUid(task.task_uid)) ?? task;
      const recalcResult = await recalculateFromTask(freshTask.task_uid);
      const updatedDeps = await dependenciesRepository.findBySchedule(scheduleId);
      const updatedTasks = await tasksRepository.findBySchedule(scheduleId);

      return apiCreated(
        {
          task: freshTask,
          tasks: updatedTasks,
          patches: recalcResult.patches,
          dependencies: updatedDeps,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: recalcResult.warnings,
        },
        "Task created"
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      const msg = (err as Error).message;
      if (msg.includes("Invalid predecessor")) {
        return apiUnprocessable(msg, "INVALID_PREDECESSOR");
      }
      return apiError(msg, 500, "INTERNAL_ERROR");
    }
  },

  async update(
    req: NextRequest,
    projectId: string,
    scheduleId: string,
    taskUid: string
  ) {
    try {
      const ctx = getRequestContext(req);
      const body = await req.json();
      const data = updateTaskSchema.parse(body) as TaskUpdate;

      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const existing = await tasksRepository.findByUid(taskUid);
      if (!existing) return apiNotFound("Task");
      if (existing.schedule_id !== scheduleId) {
        return apiError("Task does not belong to this schedule", 403, "FORBIDDEN");
      }

      if (body.updated_at) {
        const clientUpdatedAt = new Date(body.updated_at).getTime();
        const serverUpdatedAt = new Date(existing.updated_at).getTime();
        if (clientUpdatedAt < serverUpdatedAt) {
          return apiError(
            "This task was changed by another user. Reload to see the latest, or override.",
            409,
            "CONFLICT"
          );
        }
      }

      const parentChanged =
        data.parent_id !== undefined && data.parent_id !== existing.parent_id;
      let updateData: TaskUpdate & { outline_level?: number } = applyProgressRules(
        data,
        existing
      );

      if (parentChanged) {
        if (data.parent_id === taskUid) {
          return apiUnprocessable("A task cannot be its own parent", "INVALID_HIERARCHY");
        }

        let newOutlineLevel = 0;
        if (data.parent_id) {
          const parent = await tasksRepository.findByUid(data.parent_id);
          if (!parent || parent.schedule_id !== scheduleId) {
            return apiNotFound("Parent task");
          }

          const descendants = await tasksRepository.findDescendantUids(taskUid);
          if (descendants.includes(data.parent_id)) {
            return apiUnprocessable(
              "A task cannot be moved under one of its descendants",
              "INVALID_HIERARCHY"
            );
          }

          newOutlineLevel = parent.outline_level + 1;
        }

        updateData = { ...updateData, outline_level: newOutlineLevel };
      }

      if (updateData.calendar_id) {
        const calendar = await calendarsRepository.findByProjectAndId(
          ctx.tenantId,
          projectId,
          updateData.calendar_id
        );
        if (!calendar) return apiNotFound("Calendar");
      }

      const updated = await tasksRepository.update(taskUid, updateData);
      if (!updated) return apiError("Update failed", 500, "INTERNAL_ERROR");

      if (parentChanged) {
        await tasksRepository.shiftDescendantOutlineLevels(
          taskUid,
          updated.outline_level - existing.outline_level
        );
      }

      const recalcResult = parentChanged
        ? await recalculateSchedule(scheduleId)
        : await recalculateFromTask(taskUid);
      const updatedDeps = await dependenciesRepository.findBySchedule(scheduleId);
      const updatedTasks = parentChanged
        ? await tasksRepository.findBySchedule(scheduleId)
        : undefined;

      return apiSuccess(
        {
          task: updated,
          tasks: updatedTasks,
          patches: recalcResult.patches,
          dependencies: updatedDeps,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: recalcResult.warnings,
        },
        "Task updated"
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async remove(
    req: NextRequest,
    projectId: string,
    scheduleId: string,
    taskUid: string
  ) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const existing = await tasksRepository.findByUid(taskUid);
      if (!existing) return apiNotFound("Task");
      if (existing.schedule_id !== scheduleId) {
        return apiError("Task does not belong to this schedule", 403, "FORBIDDEN");
      }

      const children = await tasksRepository.findChildren(taskUid);
      const warnings: string[] = [];
      if (children.length > 0) {
        warnings.push(`Task has ${children.length} child task(s) that were deleted`);
      }

      const archivedTaskUids = await tasksRepository.archiveSubtree(taskUid);
      if (archivedTaskUids.length === 0) {
        return apiError("Delete failed", 500, "INTERNAL_ERROR");
      }

      await dependenciesRepository.deleteByTasks(archivedTaskUids);
      await tasksRepository.renumberDisplayIds(scheduleId);

      const recalcResult = await recalculateSchedule(scheduleId);
      const updatedDeps = await dependenciesRepository.findBySchedule(scheduleId);
      const updatedTasks = await tasksRepository.findBySchedule(scheduleId);

      return apiSuccess(
        {
          task_uid: taskUid,
          deleted_task_uids: archivedTaskUids,
          tasks: updatedTasks,
          patches: recalcResult.patches,
          dependencies: updatedDeps,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: [...warnings, ...recalcResult.warnings.map((w) => w.message)],
        },
        "Task deleted"
      );
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },
  async bulkRemove(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const body = await req.json();
      const taskUids: string[] = body.task_uids;
      if (!Array.isArray(taskUids) || taskUids.length === 0) {
        return apiUnprocessable("task_uids must be a non-empty array");
      }

      const allArchived: string[] = [];
      const warnings: string[] = [];

      for (const taskUid of taskUids) {
        const existing = await tasksRepository.findByUid(taskUid);
        if (!existing || existing.schedule_id !== scheduleId) continue;

        const children = await tasksRepository.findChildren(taskUid);
        if (children.length > 0) {
          warnings.push(`Task "${existing.name}" has ${children.length} child task(s) that were deleted`);
        }

        const archived = await tasksRepository.archiveSubtree(taskUid);
        allArchived.push(...archived);
      }

      if (allArchived.length === 0) {
        return apiError("No tasks were deleted", 404, "NOT_FOUND");
      }

      await dependenciesRepository.deleteByTasks(allArchived);
      await tasksRepository.renumberDisplayIds(scheduleId);

      const recalcResult = await recalculateSchedule(scheduleId);
      const updatedDeps = await dependenciesRepository.findBySchedule(scheduleId);
      const updatedTasks = await tasksRepository.findBySchedule(scheduleId);

      return apiSuccess(
        {
          deleted_task_uids: allArchived,
          tasks: updatedTasks,
          patches: recalcResult.patches,
          dependencies: updatedDeps,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: [...warnings, ...recalcResult.warnings.map((w) => w.message)],
        },
        `${allArchived.length} task(s) deleted`
      );
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  // ── Reorder tasks chronologically by start_at ───────────────
  // Preserves the parent-child hierarchy: children are sorted
  // by start_at within their parent group. Summaries sort by
  // the earliest start_at among their descendants.
  async patch(req: NextRequest, projectId: string, scheduleId: string) {
    const body = await req.json().catch(() => ({}));
    if (body?.action === "bulk_move") {
      return tasksController.bulkMove(req, projectId, scheduleId, body);
    }
    return tasksController.reorderByDate(req, projectId, scheduleId);
  },

  async bulkMove(
    req: NextRequest,
    projectId: string,
    scheduleId: string,
    body: unknown
  ) {
    try {
      const ctx = getRequestContext(req);
      const data = bulkMoveTasksSchema.parse(body);

      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const movesByTask = new Map<string, { task_uid: string; start_at: string }>();
      for (const move of data.moves) {
        movesByTask.set(move.task_uid, move);
      }
      const moves = Array.from(movesByTask.values());

      const scheduleTasks = await tasksRepository.findBySchedule(scheduleId);
      const scheduleTaskMap = new Map(
        scheduleTasks.map((task) => [task.task_uid, task])
      );
      const parentTaskUids = new Set(
        scheduleTasks
          .map((task) => task.parent_id)
          .filter((parentId): parentId is string => Boolean(parentId))
      );
      const invalidMove = moves.find((move) => {
        const task = scheduleTaskMap.get(move.task_uid);
        return (
          !task ||
          task.is_summary ||
          task.is_milestone ||
          parentTaskUids.has(move.task_uid)
        );
      });
      if (invalidMove) {
        return apiUnprocessable(
          "Only regular task bars can be relocated. Summary tasks and milestones are driven by schedule logic.",
          "INVALID_BULK_MOVE"
        );
      }

      const updated = await tasksRepository.bulkMoveStartDates(scheduleId, moves);
      if (updated.length !== moves.length) {
        return apiUnprocessable(
          "One or more selected tasks could not be moved. Reload the schedule and try again.",
          "BULK_MOVE_PARTIAL"
        );
      }

      const recalcResult = await recalculateSchedule(scheduleId);
      const updatedDeps = await dependenciesRepository.findBySchedule(scheduleId);
      const updatedTasks = await tasksRepository.findBySchedule(scheduleId);

      return apiSuccess(
        {
          tasks: updatedTasks,
          moved_task_uids: moves.map((move) => move.task_uid),
          patches: recalcResult.patches,
          dependencies: updatedDeps,
          affected_task_uids: recalcResult.affectedTaskUids,
          warnings: recalcResult.warnings,
        },
        `Moved ${moves.length} task(s)`
      );
    } catch (err) {
      if (err instanceof ZodError) return apiValidationError(err);
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },

  async reorderByDate(req: NextRequest, projectId: string, scheduleId: string) {
    try {
      const ctx = getRequestContext(req);
      const schedule = await schedulesRepository.findByProjectAndId(
        ctx.tenantId,
        projectId,
        scheduleId
      );
      if (!schedule) return apiNotFound("Schedule");

      const tasks = await tasksRepository.findBySchedule(scheduleId);
      if (tasks.length === 0) return apiSuccess({ tasks: [] }, "Nothing to reorder");

      // Build children map
      const childrenMap = new Map<string | null, Task[]>();
      for (const t of tasks) {
        const key = t.parent_id ?? null;
        const list = childrenMap.get(key) ?? [];
        list.push(t);
        childrenMap.set(key, list);
      }

      // Compute earliest start_at for each task (considering descendants)
      const taskMap = new Map(tasks.map((t) => [t.task_uid, t]));
      const earliestStart = new Map<string, number>();

      function computeEarliest(uid: string): number {
        if (earliestStart.has(uid)) return earliestStart.get(uid)!;
        const task = taskMap.get(uid);
        const own = task?.start_at ? new Date(task.start_at).getTime() : Infinity;
        const children = childrenMap.get(uid) ?? [];
        const childMin = children.reduce(
          (min, c) => Math.min(min, computeEarliest(c.task_uid)),
          Infinity
        );
        const result = Math.min(own, childMin);
        earliestStart.set(uid, result);
        return result;
      }
      for (const t of tasks) computeEarliest(t.task_uid);

      // Walk the tree depth-first, sorting children by earliest start at each level
      const ops: { task_uid: string; sort_order: number; outline_level: number; parent_id: string | null }[] = [];
      let counter = 1;

      function walk(parentId: string | null) {
        const children = (childrenMap.get(parentId) ?? []).slice().sort((a, b) => {
          const aT = earliestStart.get(a.task_uid) ?? Infinity;
          const bT = earliestStart.get(b.task_uid) ?? Infinity;
          return aT - bT;
        });
        for (const child of children) {
          ops.push({
            task_uid: child.task_uid,
            sort_order: counter++,
            outline_level: child.outline_level,
            parent_id: child.parent_id ?? null,
          });
          walk(child.task_uid);
        }
      }
      walk(null);

      await tasksRepository.bulkUpdateOrder(ops);
      await tasksRepository.renumberDisplayIds(scheduleId);
      const updatedTasks = await tasksRepository.findBySchedule(scheduleId);

      return apiSuccess({ tasks: updatedTasks }, `Reordered ${updatedTasks.length} tasks by start date`);
    } catch (err) {
      return apiError((err as Error).message, 500, "INTERNAL_ERROR");
    }
  },
};

function applyProgressRules(
  data: TaskUpdate,
  existing: Task
): TaskUpdate & { outline_level?: number } {
  const next = { ...data };
  const duration = next.duration_minutes ?? existing.duration_minutes ?? 0;
  const existingPct = Number(existing.percent_complete) || 0;

  if (next.actual_finish) {
    next.percent_complete = 100;
    next.remaining_minutes = 0;
  }

  if (next.percent_complete !== undefined) {
    const pct = Math.max(0, Math.min(100, Number(next.percent_complete) || 0));
    next.percent_complete = pct;
    if (pct === 100) {
      next.actual_finish = next.actual_finish ?? existing.actual_finish ?? existing.finish_at;
      next.remaining_minutes = 0;
    } else if (next.remaining_minutes === undefined) {
      next.remaining_minutes = Math.max(0, Math.round(duration * (1 - pct / 100)));
    }
  }

  if (next.actual_start && existingPct === 0 && next.percent_complete === undefined) {
    next.percent_complete = 1;
    if (next.remaining_minutes === undefined) {
      next.remaining_minutes = Math.max(0, Math.round(duration * 0.99));
    }
  }

  return next;
}
