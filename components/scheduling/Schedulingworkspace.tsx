"use client";

// ═══════════════════════════════════════════════════════════════
// SCHEDULING WORKSPACE — Split pane: Grid + Gantt
//
// Single source of truth for:
//   - Flat row list (shared between grid and gantt)
//   - Virtualizer (shared, gantt drives vertical scroll)
//   - Scroll synchronization
//   - Editing, keyboard nav, selection
//   - Gantt interaction (drag, resize, connect, undo/redo)
//
// Architecture:
//   Left pane (Grid): overflow-y hidden, synced from gantt
//   Right pane (Gantt): overflow auto, drives vertical scroll
//   Resizable divider between them
//   Optional right panel: Dependency editor
// ═══════════════════════════════════════════════════════════════

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUpDown,
  CalendarDays,
  ChevronDown,
  FileText,
  Filter,
  IndentDecrease,
  IndentIncrease,
  Keyboard,
  Link2,
  MoreHorizontal,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type {
  Task,
  Dependency,
  TimescaleLevel,
  LinkType,
  LagUnit,
  Calendar,
  TaskUpdate,
  SavedView,
  ViewFilter,
  ScheduleBaselineTask,
} from "@/types";
import { useTaskStore } from "@/lib/stores/task-store";
import { useDependencyStore } from "@/lib/stores/dependency-store";
import { useScheduleStore } from "@/lib/stores/schedule-store";
import { useUIStore, type UndoEntry } from "@/lib/stores/ui-store";
import { useUpdateSchedule } from "@/hooks/useSchedule";
import {
  useUpdateTask,
  useBulkMoveTasks,
  useUpdatePredecessors,
  useCreateTask,
  useDeleteTask,
  useDeleteTasks,
  useReorderTasksByDate,
  useRecalculateSchedule,
} from "@/hooks/useTasks";
import {
  useCreateDependency,
  useUpdateDependency,
  useDeleteDependency,
} from "@/hooks/useDependencyMutations";
import { useCalendars } from "@/hooks/useCalendar";
import { useBaseline, useSaveBaseline } from "@/hooks/useBaseline";
import { useSaveAsTemplate } from "@/hooks/useTemplates";
import {
  useCreateSavedView,
  useDeleteSavedView,
  useSavedViews,
} from "@/hooks/useSavedViews";
import { useGanttInteraction } from "@/hooks/useGanttInteraction";
import { getConstructionFieldValue } from "@/lib/construction-fields";
import { TaskDocumentsButton } from "@/app/components/TaskDocumentsButton";
import { parseDuration, parseGridDate } from "@/lib/grid-helpers";
import { computeEffectiveHoursPerDay } from "@/lib/scheduling/calendar-resolver";
import { ScheduleHealthBadge } from "./ScheduleHealthBadge";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { BUILT_IN_VIEWS, getBuiltInView, getBuiltInViewOrDefault } from "@/lib/scheduling/view-presets";

// Grid components
import { GridHeader } from "./grid/GridHeader";
import { GridRow } from "./grid/GridRow";
import {
  GRID_COLUMNS,
  ROW_HEIGHT,
  HEADER_HEIGHT,
  type ColumnDef,
  type ColumnField,
} from "./grid/columns";

// Gantt components
import { GanttTimescaleHeader } from "./gantt/GanttTimescaleHeader";
import { InteractiveGanttRow } from "./gantt/InteractiveGanttRow";
import { DependencyOverlay } from "./gantt/DependencyOverlay";
import { DependencyContextMenu } from "./gantt/DependencyContextMenu";
import { BaselineBar } from "./gantt/BaselineBar";
import { DependencyEditorPanel } from "./DependencyEditorPanel";
import {
  ZOOM_CONFIGS,
  TIMESCALE_HEADER_HEIGHT,
  computeDateRange,
  dateToX,
  generateNonWorkingColumns,
} from "@/lib/gantt/timescale";
import { parsePredecessorString } from "@/lib/scheduling";

const TaskDetailsPanel = dynamic(
  () => import("./TaskDetailsPanel").then((mod) => mod.TaskDetailsPanel),
  { ssr: false }
);
const CalendarManagerPanel = dynamic(
  () =>
    import("./CalenderManagerPanel").then((mod) => mod.CalendarManagerPanel),
  { ssr: false }
);
const ImportExportControls = dynamic(
  () =>
    import("./ImportExportControls").then((mod) => mod.ImportExportControls),
  { ssr: false }
);

// ── Types ─────────────────────────────────────────────────────

interface WorkspaceProps {
  projectId: string;
  scheduleId: string;
  projectStartDate: string;
  calendar?: Calendar;
  hoursPerDay?: number;
}

interface FlatRow {
  task: Task;
  hasChildren: boolean;
}

type SortState = { field: ColumnField; direction: "asc" | "desc" } | null;
type SidePanelTab = "details" | "progress" | "calendars" | "links" | null;

type GanttMarquee = {
  pointerId: number;
  button: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

interface FilterState {
  area: string;
  trade: string;
  zone: string;
  building: string;
  level_floor: string;
  responsible_company: string;
  critical: boolean;
  milestone: boolean;
  longLead: boolean;
  permitInspection: boolean;
  dateFrom: string;
  dateTo: string;
  percentMin: string;
  percentMax: string;
  floatMin: string;
  floatMax: string;
}

const EMPTY_FILTERS: FilterState = {
  area: "",
  trade: "",
  zone: "",
  building: "",
  level_floor: "",
  responsible_company: "",
  critical: false,
  milestone: false,
  longLead: false,
  permitInspection: false,
  dateFrom: "",
  dateTo: "",
  percentMin: "",
  percentMax: "",
  floatMin: "",
  floatMax: "",
};

// Escape an arbitrary string so it can be safely embedded inside a CSS
// attribute selector value. Used by the keyboard-nav highlight code to
// query rows by `data-task-uid` — task UIDs are UUIDs in practice but
// any unexpected character (`"`, `\`, etc.) would break the selector
// and silently lose the highlight. Falls back to a manual escape when
// `CSS.escape` isn't available (older runtimes, SSR, JSDOM).
function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function getSortValue(task: Task, field: ColumnField): number | string {
  switch (field) {
    case "critical":
      return task.is_critical ? 1 : 0;
    case "total_float":
      return task.total_float_min ?? Number.POSITIVE_INFINITY;
    case "free_float":
      return task.free_float_min ?? Number.POSITIVE_INFINITY;
    case "start_variance":
      return 0;
    case "finish_variance":
      return 0;
    case "duration":
      return task.duration_minutes;
    case "percent_complete":
      return Number(task.percent_complete) || 0;
    case "start":
      return task.start_at ? new Date(task.start_at).getTime() : 0;
    case "finish":
      return task.finish_at ? new Date(task.finish_at).getTime() : 0;
    case "deadline":
      return task.deadline ? new Date(task.deadline).getTime() : 0;
    case "actual_start":
      return task.actual_start ? new Date(task.actual_start).getTime() : 0;
    case "actual_finish":
      return task.actual_finish ? new Date(task.actual_finish).getTime() : 0;
    case "remaining_duration":
      return task.remaining_minutes ?? task.duration_minutes;
    case "status":
      return Number(task.percent_complete) >= 100 || task.actual_finish
        ? 2
        : Number(task.percent_complete) > 0 || task.actual_start
        ? 1
        : 0;
    case "display_id":
      return task.display_id;
    case "area":
      return task.area ?? "";
    case "trade":
      return task.trade ?? "";
    case "zone":
      return task.zone ?? "";
    case "building":
      return task.building ?? "";
    case "level_floor":
      return task.level_floor ?? "";
    case "work_package":
      return task.work_package ?? "";
    case "responsible_company":
      return task.responsible_company ?? "";
    case "is_long_lead":
      return task.is_long_lead ? 1 : 0;
    case "is_permit_inspection":
      return task.is_permit_inspection ? 1 : 0;
    case "weekend_work_override":
      return task.weekend_work_override ? 1 : 0;
    default:
      return task.sort_order;
  }
}

function varianceInMinutes(
  current: string | null | undefined,
  baseline: string | null | undefined
): number | null {
  if (!current || !baseline) return null;
  const currentTime = new Date(current).getTime();
  const baselineTime = new Date(baseline).getTime();
  if (Number.isNaN(currentTime) || Number.isNaN(baselineTime)) return null;
  return Math.round((currentTime - baselineTime) / (1000 * 60));
}

function taskPassesFilters(
  task: Task,
  taskMap: Map<string, Task>,
  searchQuery: string,
  filters: FilterState,
  viewFilters: ViewFilter[],
  today = new Date()
): boolean {
  const search = searchQuery.trim().toLowerCase();
  if (search && !task.name.toLowerCase().includes(search)) return false;

  const eqText = (value: string | null | undefined, filterValue: string) =>
    !filterValue || (value ?? "") === filterValue;

  const area = getConstructionFieldValue(task, taskMap, "area");
  const trade = getConstructionFieldValue(task, taskMap, "trade");
  const zone = getConstructionFieldValue(task, taskMap, "zone");
  const building = getConstructionFieldValue(task, taskMap, "building");
  const levelFloor = getConstructionFieldValue(task, taskMap, "level_floor");
  const responsibleCompany = getConstructionFieldValue(
    task,
    taskMap,
    "responsible_company"
  );

  if (!eqText(area, filters.area)) return false;
  if (!eqText(trade, filters.trade)) return false;
  if (!eqText(zone, filters.zone)) return false;
  if (!eqText(building, filters.building)) return false;
  if (!eqText(levelFloor, filters.level_floor)) return false;
  if (!eqText(responsibleCompany, filters.responsible_company)) return false;
  if (filters.critical && !task.is_critical) return false;
  if (filters.milestone && !task.is_milestone) return false;
  if (filters.longLead && !task.is_long_lead) return false;
  if (filters.permitInspection && !task.is_permit_inspection) return false;

  const pct = Number(task.percent_complete) || 0;
  if (filters.percentMin && pct < Number(filters.percentMin)) return false;
  if (filters.percentMax && pct > Number(filters.percentMax)) return false;

  const floatDays = (task.total_float_min ?? 0) / (8 * 60);
  if (filters.floatMin && floatDays < Number(filters.floatMin)) return false;
  if (filters.floatMax && floatDays > Number(filters.floatMax)) return false;

  if (filters.dateFrom || filters.dateTo) {
    if (!taskIntersectsDateRange(task, filters.dateFrom, filters.dateTo))
      return false;
  }

  for (const filter of viewFilters) {
    if (
      filter.field === "critical" &&
      filter.value === true &&
      !task.is_critical
    )
      return false;
    if (
      filter.field === "milestone" &&
      filter.value === true &&
      !task.is_milestone
    )
      return false;
    if (
      filter.field === "is_long_lead" &&
      filter.value === true &&
      !task.is_long_lead
    )
      return false;
    if (
      filter.field === "is_permit_inspection" &&
      filter.value === true &&
      !task.is_permit_inspection
    )
      return false;
    if (
      [
        "area",
        "trade",
        "zone",
        "building",
        "level_floor",
        "responsible_company",
      ].includes(filter.field) &&
      filter.operator === "eq" &&
      String(
        filter.field === "area"
          ? area
          : filter.field === "trade"
          ? trade
          : filter.field === "zone"
          ? zone
          : filter.field === "building"
          ? building
          : filter.field === "level_floor"
          ? levelFloor
          : responsibleCompany
      ) !== String(filter.value ?? "")
    ) {
      return false;
    }
    if (
      filter.field === "percent_complete" &&
      filter.operator === "gte" &&
      pct < Number(filter.value)
    )
      return false;
    if (
      filter.field === "percent_complete" &&
      filter.operator === "lte" &&
      pct > Number(filter.value)
    )
      return false;
    if (
      filter.field === "total_float" &&
      filter.operator === "gte" &&
      floatDays < Number(filter.value)
    )
      return false;
    if (
      filter.field === "total_float" &&
      filter.operator === "lte" &&
      floatDays > Number(filter.value)
    )
      return false;
    if (filter.field === "date_range" && filter.value === "next_14_days") {
      const end = new Date(today);
      end.setDate(end.getDate() + 14);
      if (!taskIntersectsDateRange(task, toInputDate(today), toInputDate(end)))
        return false;
    }
    if (
      filter.field === "date_range" &&
      typeof filter.value === "object" &&
      filter.value !== null
    ) {
      const range = filter.value as { from?: string; to?: string };
      if (!taskIntersectsDateRange(task, range.from ?? "", range.to ?? ""))
        return false;
    }
  }

  return true;
}

function taskIntersectsDateRange(
  task: Task,
  from: string,
  to: string
): boolean {
  const start = task.start_at ? new Date(task.start_at) : null;
  const finish = task.finish_at ? new Date(task.finish_at) : start;
  if (!start && !finish) return false;
  const fromDate = from ? new Date(`${from}T00:00:00`) : null;
  const toDate = to ? new Date(`${to}T23:59:59`) : null;
  const taskStart = start ?? finish!;
  const taskFinish = finish ?? start!;
  if (fromDate && taskFinish < fromDate) return false;
  if (toDate && taskStart > toDate) return false;
  return true;
}

function toInputDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function uniqueOptions(
  tasks: Task[],
  taskMap: Map<string, Task>,
  field:
    | "area"
    | "trade"
    | "zone"
    | "building"
    | "level_floor"
    | "responsible_company"
): string[] {
  return Array.from(
    new Set(
      tasks
        .map((task) => getConstructionFieldValue(task, taskMap, field))
        .filter(
          (value): value is string =>
            typeof value === "string" && value.trim().length > 0
        )
    )
  ).sort((a, b) => a.localeCompare(b));
}

function parseBooleanEdit(rawValue: string): boolean {
  return ["yes", "true", "1"].includes(rawValue.trim().toLowerCase());
}

function manualFiltersToViewFilters(filters: FilterState): ViewFilter[] {
  const result: ViewFilter[] = [];
  const addEq = (field: string, value: string | boolean) => {
    if (value !== "" && value !== false) {
      result.push({ field, operator: "eq", value });
    }
  };

  addEq("area", filters.area);
  addEq("trade", filters.trade);
  addEq("zone", filters.zone);
  addEq("building", filters.building);
  addEq("level_floor", filters.level_floor);
  addEq("responsible_company", filters.responsible_company);
  addEq("critical", filters.critical);
  addEq("milestone", filters.milestone);
  addEq("is_long_lead", filters.longLead);
  addEq("is_permit_inspection", filters.permitInspection);

  if (filters.dateFrom || filters.dateTo) {
    result.push({
      field: "date_range",
      operator: "eq",
      value: { from: filters.dateFrom, to: filters.dateTo },
    });
  }
  if (filters.percentMin)
    result.push({
      field: "percent_complete",
      operator: "gte",
      value: Number(filters.percentMin),
    });
  if (filters.percentMax)
    result.push({
      field: "percent_complete",
      operator: "lte",
      value: Number(filters.percentMax),
    });
  if (filters.floatMin)
    result.push({
      field: "total_float",
      operator: "gte",
      value: Number(filters.floatMin),
    });
  if (filters.floatMax)
    result.push({
      field: "total_float",
      operator: "lte",
      value: Number(filters.floatMax),
    });
  return result;
}

// ═══════════════════════════════════════════════════════════════

export function SchedulingWorkspace({
  projectId,
  scheduleId,
  projectStartDate,
  calendar,
  hoursPerDay = 8,
}: WorkspaceProps) {
  const tasks = useTaskStore((s) => s.tasks) ?? [];
  const taskMap = useTaskStore((s) => s.taskMap) ?? new Map();
  const schedule = useScheduleStore((s) => s.schedule);
  const dependencies = useDependencyStore((s) => s.dependencies) ?? [];
  const predecessorMap =
    useDependencyStore((s) => s.predecessorMap) ?? new Map();
  const successorMap = useDependencyStore((s) => s.successorMap) ?? new Map();
  const selectedTaskUid = useUIStore((s) => s.selectedTaskUid);
  const selectedTaskUids = useUIStore((s) => s.selectedTaskUids) ?? [];
  const checkedTaskUidSet = useUIStore((s) => s.checkedTaskUids) ?? new Set();
  const checkedTaskUids = useMemo(
    () => Array.from(checkedTaskUidSet),
    [checkedTaskUidSet]
  );
  const selectTask = useUIStore((s) => s.selectTask);
  const toggleTaskSelection = useUIStore((s) => s.toggleTaskSelection);
  const checkTasks = useUIStore((s) => s.checkTasks);
  const clearSelectedTasks = useUIStore((s) => s.clearSelectedTasks);
  const collapsedTasks = useUIStore((s) => s.collapsedTasks) ?? new Set();
  const toggleExpand = useUIStore((s) => s.toggleExpand);
  const timescale = useUIStore((s) => s.timescale);
  const setTimescale = useUIStore((s) => s.setTimescale);
  const showCriticalPath = useUIStore((s) => s.showCriticalPath);
  const toggleCriticalPath = useUIStore((s) => s.toggleCriticalPath);
  const showCriticalOnly = useUIStore((s) => s.showCriticalOnly);
  const toggleCriticalOnly = useUIStore((s) => s.toggleCriticalOnly);
  const showTodayLine = useUIStore((s) => s.showTodayLine);
  const toggleTodayLine = useUIStore((s) => s.toggleTodayLine);
  const pushUndo = useUIStore((s) => s.pushUndo);
  const undo = useUIStore((s) => s.undo);
  const redo = useUIStore((s) => s.redo);
  const undoCount = useUIStore((s) => s.undoStack?.length ?? 0);
  const redoCount = useUIStore((s) => s.redoStack?.length ?? 0);
  const saveStatus = useUIStore((s) => s.saveStatus);
  const setSaveStatus = useUIStore((s) => s.setSaveStatus);

  const updateTaskMutation = useUpdateTask(projectId, scheduleId);
  const bulkMoveTasksMutation = useBulkMoveTasks(projectId, scheduleId);
  const updatePredsMutation = useUpdatePredecessors(projectId, scheduleId);
  const createTaskMutation = useCreateTask(projectId, scheduleId);
  const deleteTaskMutation = useDeleteTask(projectId, scheduleId);
  const deleteTasksMutation = useDeleteTasks(projectId, scheduleId);
  const reorderByDateMutation = useReorderTasksByDate(projectId, scheduleId);
  const recalculateMutation   = useRecalculateSchedule(projectId, scheduleId);
  const createDepMutation = useCreateDependency(projectId, scheduleId);
  const updateDepMutation = useUpdateDependency(projectId, scheduleId);
  const deleteDepMutation = useDeleteDependency(projectId, scheduleId);
  const updateScheduleMutation = useUpdateSchedule(projectId, scheduleId);
  const calendarsQuery = useCalendars(projectId);
  const baselineQuery = useBaseline(projectId, scheduleId);
  const saveBaselineMutation = useSaveBaseline(projectId, scheduleId);
  const saveAsTemplateMutation = useSaveAsTemplate(projectId);
  const savedViewsQuery = useSavedViews(projectId, scheduleId);
  const createSavedViewMutation = useCreateSavedView(projectId, scheduleId);
  const deleteSavedViewMutation = useDeleteSavedView(projectId, scheduleId);
  const [sortState, setSortState] = useState<SortState>(null);
  const [activeViewId, setActiveViewId] = useState("builtin:primary");
  const [searchQuery, setSearchQuery] = useState("");
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [customViewName, setCustomViewName] = useState("");
  const [saveViewMode, setSaveViewMode] = useState<"all" | "selected">("all");
  const [parentChildPrompt, setParentChildPrompt] = useState<{
    parentUids: string[];
    allSelected: string[];
    onResult: (uids: string[]) => void;
  } | null>(null);
  const [shortcutPanelOpen, setShortcutPanelOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [showBaseline, setShowBaseline] = useState(false);
  const [activeSidePanel, setActiveSidePanel] = useState<SidePanelTab>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateDesc, setTemplateDesc] = useState("");
  const [templateCategory, setTemplateCategory] = useState("Custom");
  const [flagsMenuOpen, setFlagsMenuOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<{
    task: Task;
    x: number;
    y: number;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<
    | {
        kind: "tasks";
        taskUids: string[];
        title: string;
        description: string;
      }
    | {
        kind: "view";
        title: string;
        description: string;
        savedViewId?: string;
        builtInViewId?: string;
      }
    | null
  >(null);
  const calendars = useMemo(() => {
    const loaded = calendarsQuery.data ?? [];
    if (loaded.length > 0) return loaded;
    return calendar ? [calendar] : [];
  }, [calendar, calendarsQuery.data]);
  const calendarsById = useMemo(
    () => new Map(calendars.map((entry) => [entry.id, entry])),
    [calendars]
  );
  const effectiveDefaultCalendar = useMemo(() => {
    if (schedule?.default_calendar_id) {
      return calendarsById.get(schedule.default_calendar_id) ?? calendar ?? null;
    }
    return calendar ?? calendars[0] ?? null;
  }, [schedule?.default_calendar_id, calendarsById, calendar, calendars]);
  // P0 BUG FIX (2026-05-24): never trust the calendar row's stored
  // `hours_per_day` blindly — it can disagree with the workweek windows
  // (e.g. Mon=08:00–12:00 stored alongside hours_per_day=8). Derive
  // the effective value from the workweek so the grid's Duration cell
  // parser/formatter agrees with the scheduling engine's recalc math.
  // The page-level prop is now only a last-resort fallback.
  const effectiveHoursPerDay = useMemo(() => {
    if (effectiveDefaultCalendar?.workweek) {
      return computeEffectiveHoursPerDay(
        effectiveDefaultCalendar.workweek,
        Number(effectiveDefaultCalendar.hours_per_day) || hoursPerDay || 8
      );
    }
    return hoursPerDay || 8;
  }, [effectiveDefaultCalendar, hoursPerDay]);
  const thresholdDays = Math.round(
    (schedule?.critical_threshold ?? 0) / (effectiveHoursPerDay * 60)
  );
  const [thresholdInput, setThresholdInput] = useState(String(thresholdDays));
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const flagsMenuRef = useRef<HTMLDivElement | null>(null);
  const savedViews = savedViewsQuery.data ?? [];
  const hiddenBuiltInViewIds = useMemo(() => {
    const raw = schedule?.view_state?.hidden_builtin_views;
    return Array.isArray(raw)
      ? raw.filter((value): value is string => typeof value === "string")
      : [];
  }, [schedule?.view_state]);
  const visibleBuiltInViews = useMemo(
    () =>
      BUILT_IN_VIEWS.filter(
        (view) =>
          view.id === "primary" || !hiddenBuiltInViewIds.includes(view.id)
      ),
    [hiddenBuiltInViewIds]
  );
  const baselineSnapshot = baselineQuery.data ?? null;
  const baselineTaskMap = useMemo(() => {
    const map = new Map<string, ScheduleBaselineTask>();
    for (const baselineTask of baselineSnapshot?.tasks ?? []) {
      map.set(baselineTask.task_uid, baselineTask);
    }
    return map;
  }, [baselineSnapshot]);
  const activeSavedView = activeViewId.startsWith("saved:")
    ? savedViews.find((view) => `saved:${view.id}` === activeViewId)
    : undefined;
  const activeBuiltInView = activeViewId.startsWith("builtin:")
    ? visibleBuiltInViews.find(
        (view) => view.id === activeViewId.replace("builtin:", "")
      ) ?? getBuiltInView(activeViewId.replace("builtin:", ""))
    : undefined;
  const activeView =
    activeSavedView ?? activeBuiltInView ?? getBuiltInViewOrDefault("primary");
  const activeViewFilters = activeView?.filters ?? [];
  const activeViewTaskUids = (activeSavedView as SavedView | undefined)?.task_uids ?? null;
  const activeGroupBy = activeView?.group_by;
  const isSaving =
    updateTaskMutation.isPending ||
    bulkMoveTasksMutation.isPending ||
    updatePredsMutation.isPending ||
    createTaskMutation.isPending ||
    deleteTaskMutation.isPending ||
    createDepMutation.isPending ||
    updateDepMutation.isPending ||
    deleteDepMutation.isPending ||
    updateScheduleMutation.isPending ||
    saveBaselineMutation.isPending ||
    createSavedViewMutation.isPending ||
    deleteTasksMutation.isPending ||
    deleteSavedViewMutation.isPending;

  useEffect(() => {
    setSaveStatus(isSaving ? "saving" : "saved");
  }, [isSaving, setSaveStatus]);

  const visibleColumns = useMemo<ColumnDef[]>(() => {
    const visibleFields = new Set(
      (activeView?.columns ?? [])
        .filter((column) => column.visible !== false)
        .map((column) => column.field)
    );
    if (visibleFields.size === 0) return GRID_COLUMNS;
    return GRID_COLUMNS.filter((column) => visibleFields.has(column.field));
  }, [activeView]);

  useEffect(() => {
    setThresholdInput(String(thresholdDays));
  }, [thresholdDays]);

  useEffect(() => {
    toast.info("Scheduling navigation tip", {
      description:
        "Use arrow keys to move cells. Drag empty Gantt space to pan. Ctrl/Alt + mouse wheel zooms.",
      duration: 5000,
    });
  }, [scheduleId]);

  useEffect(() => {
    if (!shortcutPanelOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShortcutPanelOpen(false);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [shortcutPanelOpen]);

  // Press "?" anywhere (outside an input) to open the shortcuts
  // cheat-sheet. Standard SaaS pattern (Linear, GitHub, Notion).
  // Press Cmd-K / Ctrl-K to open the Command Palette (works inside
  // cells too — power users hit this constantly).
  useEffect(() => {
    const handleGlobalKey = (event: KeyboardEvent) => {
      // Cmd-K / Ctrl-K — always opens the palette, even mid-edit.
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (event.key !== "?") return;
      const target = event.target as HTMLElement | null;
      // Don't hijack ? when the user is typing into a cell/field.
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setShortcutPanelOpen(true);
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, []);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideTrigger = moreMenuRef.current?.contains(target);
      const insidePopover = moreMenuPopoverRef.current?.contains(target);
      if (!insideTrigger && !insidePopover) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [moreMenuOpen]);

  useEffect(() => {
    if (!flagsMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!flagsMenuRef.current?.contains(event.target as Node)) {
        setFlagsMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [flagsMenuOpen]);

  useEffect(() => {
    if (activeView?.timescale && activeView.timescale !== timescale) {
      setTimescale(activeView.timescale);
    }
    if (activeView?.sort_by?.field) {
      setSortState({
        field: activeView.sort_by.field as ColumnField,
        direction: activeView.sort_by.direction,
      });
    } else {
      setSortState(null);
    }
  }, [activeViewId]);

  useEffect(() => {
    if (
      activeViewId.startsWith("builtin:") &&
      !visibleBuiltInViews.some((view) => `builtin:${view.id}` === activeViewId)
    ) {
      setActiveViewId("builtin:primary");
    }
  }, [activeViewId, visibleBuiltInViews]);

  const commitCriticalThreshold = useCallback(() => {
    const nextDays = Math.max(0, Math.round(Number(thresholdInput) || 0));
    const nextMinutes = nextDays * effectiveHoursPerDay * 60;
    if (nextMinutes === (schedule?.critical_threshold ?? 0)) {
      setThresholdInput(String(nextDays));
      return;
    }
    updateScheduleMutation.mutate({ critical_threshold: nextMinutes });
  }, [
    thresholdInput,
    effectiveHoursPerDay,
    schedule?.critical_threshold,
    updateScheduleMutation,
  ]);

  const handleSort = useCallback((field: ColumnField) => {
    setSortState((current) => {
      if (current?.field !== field) return { field, direction: "desc" };
      if (current.direction === "desc") return { field, direction: "asc" };
      return null;
    });
  }, []);

  // ── Dependency context menu ────────────────────────────────
  const [ctxMenu, setCtxMenu] = useState<{
    dep: Dependency;
    x: number;
    y: number;
  } | null>(null);

  // ── Split pane ─────────────────────────────────────────────
  const containerRef = useRef<HTMLDivElement>(null);
  const [splitPx, setSplitPx] = useState<number | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState(1440);
  const [panelWidth, setPanelWidth] = useState(460);
  // isMounted gates every SSR-sensitive layout value so the first client render
  // matches the server HTML exactly (avoiding hydration mismatches).
  const [isMounted, setIsMounted] = useState(false);
  const isDraggingSplit = useRef(false);
  const isDraggingPanel = useRef(false);
  const safeWidth = isMounted ? workspaceWidth : 1440;
  const safePanelWidth = isMounted ? panelWidth : 460;
  const inlineSidePanel = activeSidePanel !== null && safeWidth >= 1280;
  const overlaySidePanel = activeSidePanel !== null && !inlineSidePanel;
  const gridMinWidth = safeWidth < 900 ? 320 : 380;
  const ganttMinWidth = 320;
  // Calendar panel needs more room: 680px min to fit its two-column layout.
  const panelMinWidth = activeSidePanel === "calendars" ? 680 : 380;
  const effectivePanelWidth = Math.max(
    panelMinWidth,
    Math.min(
      safePanelWidth,
      Math.max(
        panelMinWidth,
        Math.floor(safeWidth * (activeSidePanel === "calendars" ? 0.52 : 0.42))
      )
    )
  );
  const clampGridSplit = useCallback(
    (nextSplit: number, nextWorkspaceWidth = workspaceWidth) => {
      const panelSpace = inlineSidePanel ? effectivePanelWidth + 4 : 0;
      const maxSplit = Math.max(
        gridMinWidth,
        nextWorkspaceWidth - 42 - 4 - panelSpace - ganttMinWidth
      );
      return Math.max(gridMinWidth, Math.min(maxSplit, nextSplit));
    },
    [
      effectivePanelWidth,
      ganttMinWidth,
      gridMinWidth,
      inlineSidePanel,
      workspaceWidth,
    ]
  );

  // Default split: balanced grid/Gantt view so task names do not feel clipped.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateLayout = (width: number, initial = false) => {
      setWorkspaceWidth(width);
      setSplitPx((current) =>
        clampGridSplit(
          // Bias the default split toward the Gantt — users can drag the
          // grid wider when they need more columns, but the chart should be
          // the visual centerpiece on first load.
          current ?? Math.round(width * (width < 1100 ? 0.5 : 0.38)),
          width
        )
      );
      const calMultiplier = activeSidePanel === "calendars" ? 0.52 : 0.42;
      setPanelWidth((current) =>
        Math.max(
          panelMinWidth,
          Math.min(
            current,
            Math.max(panelMinWidth, Math.floor(width * calMultiplier))
          )
        )
      );
      // Mark mounted after the first real measurement so SSR-safe fallbacks stop
      // being used and derived layout values reflect the actual viewport.
      if (initial) setIsMounted(true);
    };

    updateLayout(container.offsetWidth, true);

    const observer = new ResizeObserver((entries) => {
      const width = Math.round(
        entries[0]?.contentRect.width ?? container.offsetWidth
      );
      updateLayout(width);
    });
    observer.observe(container);

    return () => observer.disconnect();
  }, [clampGridSplit, panelMinWidth]);

  useEffect(() => {
    if (panelWidth < panelMinWidth) {
      setPanelWidth(panelMinWidth);
    }
  }, [panelMinWidth, panelWidth]);

  const handleSplitDragStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      isDraggingSplit.current = true;
      const startX = e.clientX;
      const startSplit = splitPx ?? Math.round(workspaceWidth * 0.46);

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        setSplitPx(clampGridSplit(startSplit + delta));
      };

      const onUp = () => {
        isDraggingSplit.current = false;
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [clampGridSplit, splitPx, workspaceWidth]
  );

  const handleSplitDoubleClick = useCallback(() => {
    // Reset to the same gantt-favoured default the workspace uses on load.
    setSplitPx(
      clampGridSplit(
        Math.round(workspaceWidth * (workspaceWidth < 1100 ? 0.5 : 0.38))
      )
    );
  }, [clampGridSplit, workspaceWidth]);

  const handlePanelDragStart = useCallback(
    (e: React.MouseEvent) => {
      if (!inlineSidePanel) return;
      e.preventDefault();
      isDraggingPanel.current = true;
      const startX = e.clientX;
      const startWidth = effectivePanelWidth;
      const maxPanelWidth = Math.max(
        panelMinWidth,
        Math.min(620, Math.floor(workspaceWidth * 0.46))
      );

      const onMove = (ev: MouseEvent) => {
        const delta = startX - ev.clientX;
        const nextWidth = Math.max(
          panelMinWidth,
          Math.min(maxPanelWidth, startWidth + delta)
        );
        setPanelWidth(nextWidth);
      };

      const onUp = () => {
        isDraggingPanel.current = false;
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [effectivePanelWidth, inlineSidePanel, panelMinWidth, workspaceWidth]
  );

  // ── Flat rows ──────────────────────────────────────────────
  const flatRows: FlatRow[] = useMemo(() => {
    if (!tasks || !taskMap) return [];
    const sorted = [...tasks]
      .filter((t) => !t.archived_at)
      .sort((a, b) => a.sort_order - b.sort_order);

    const childrenMap = new Map<string, Task[]>();
    for (const t of sorted) {
      if (t.parent_id) {
        const list = childrenMap.get(t.parent_id) ?? [];
        list.push(t);
        childrenMap.set(t.parent_id, list);
      }
    }

    const hasCriticalDescendant = (taskUid: string): boolean => {
      const children = childrenMap.get(taskUid) ?? [];
      for (const child of children) {
        if (child.is_critical || hasCriticalDescendant(child.task_uid)) {
          return true;
        }
      }
      return false;
    };

    const passesFiltersOrHasMatchingDescendant = (task: Task): boolean => {
      if (
        taskPassesFilters(
          task,
          taskMap,
          searchQuery,
          filters,
          activeViewFilters
        )
      ) {
        return true;
      }
      const children = childrenMap.get(task.task_uid) ?? [];
      return children.some((child) =>
        passesFiltersOrHasMatchingDescendant(child)
      );
    };

    const isVisible = (task: Task): boolean => {
      if (!task.parent_id) return true;
      let current: Task | undefined = taskMap.get(task.parent_id);
      while (current) {
        if (collapsedTasks.has(current.task_uid)) return false;
        current = current.parent_id
          ? taskMap.get(current.parent_id)
          : undefined;
      }
      return true;
    };

    // Manual task selection set (from saved view with task_uids)
    const taskUidSet = activeViewTaskUids
      ? new Set(activeViewTaskUids)
      : null;

    const result: FlatRow[] = [];
    for (const task of sorted) {
      if (!isVisible(task)) continue;
      // If view has manual task selection, only show those tasks
      if (taskUidSet && !taskUidSet.has(task.task_uid)) continue;
      if (
        showCriticalOnly &&
        !task.is_critical &&
        !hasCriticalDescendant(task.task_uid)
      ) {
        continue;
      }
      if (!taskUidSet && !passesFiltersOrHasMatchingDescendant(task)) {
        continue;
      }
      result.push({
        task,
        hasChildren: (childrenMap.get(task.task_uid)?.length ?? 0) > 0,
      });
    }

    const groupSorted = activeGroupBy
      ? [...result].sort((a, b) => {
          const av = String((a.task as any)[activeGroupBy] ?? "");
          const bv = String((b.task as any)[activeGroupBy] ?? "");
          return av.localeCompare(bv) || a.task.sort_order - b.task.sort_order;
        })
      : result;

    if (!sortState) return groupSorted;

    return [...groupSorted].sort((a, b) => {
      const direction = sortState.direction === "asc" ? 1 : -1;
      const valueA =
        sortState.field === "start_variance"
          ? varianceInMinutes(
              a.task.start_at,
              baselineTaskMap.get(a.task.task_uid)?.baseline_start
            ) ?? 0
          : sortState.field === "finish_variance"
          ? varianceInMinutes(
              a.task.finish_at,
              baselineTaskMap.get(a.task.task_uid)?.baseline_finish
            ) ?? 0
          : getSortValue(a.task, sortState.field);
      const valueB =
        sortState.field === "start_variance"
          ? varianceInMinutes(
              b.task.start_at,
              baselineTaskMap.get(b.task.task_uid)?.baseline_start
            ) ?? 0
          : sortState.field === "finish_variance"
          ? varianceInMinutes(
              b.task.finish_at,
              baselineTaskMap.get(b.task.task_uid)?.baseline_finish
            ) ?? 0
          : getSortValue(b.task, sortState.field);

      if (valueA < valueB) return -1 * direction;
      if (valueA > valueB) return 1 * direction;
      return a.task.sort_order - b.task.sort_order;
    });
  }, [
    tasks,
    taskMap,
    collapsedTasks,
    showCriticalOnly,
    sortState,
    searchQuery,
    filters,
    activeViewFilters,
    activeViewTaskUids,
    activeGroupBy,
    baselineTaskMap,
  ]);

  // Row index map for dependency overlay
  const rowIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    flatRows.forEach((r, i) => map.set(r.task.task_uid, i));
    return map;
  }, [flatRows]);

  // ── Scroll refs ────────────────────────────────────────────
  const gridHeaderRef = useRef<HTMLDivElement>(null);
  const gridBodyRef = useRef<HTMLDivElement>(null);
  const ganttBodyRef = useRef<HTMLDivElement>(null);
  const isSyncing = useRef(false);
  const ganttScrollRafRef = useRef<number | null>(null);
  const ganttMarqueeRef = useRef<GanttMarquee | null>(null);
  const [ganttMarquee, setGanttMarquee] = useState<GanttMarquee | null>(null);

  // Virtualizer: gantt scroll container drives vertical scroll
  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => ganttBodyRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  // Scroll sync: gantt drives, grid follows
  const handleGanttScroll = useCallback(() => {
    if (isSyncing.current) return;
    const gantt = ganttBodyRef.current;
    const grid = gridBodyRef.current;
    if (gantt && grid) {
      isSyncing.current = true;
      grid.scrollTop = gantt.scrollTop;
      requestAnimationFrame(() => {
        isSyncing.current = false;
      });
    }
  }, []);

  // ── Gantt horizontal scroll state (for timescale header) ──
  const [ganttScrollLeft, setGanttScrollLeft] = useState(0);
  const [ganttViewportWidth, setGanttViewportWidth] = useState(800);

  useEffect(() => {
    const gantt = ganttBodyRef.current;
    if (!gantt) return;

    const syncViewport = () => {
      setGanttScrollLeft(gantt.scrollLeft);
      setGanttViewportWidth(gantt.clientWidth);
    };

    syncViewport();
    const observer = new ResizeObserver(syncViewport);
    observer.observe(gantt);

    return () => observer.disconnect();
  }, [splitPx, effectivePanelWidth, activeSidePanel]);

  useEffect(() => {
    return () => {
      if (ganttScrollRafRef.current !== null) {
        cancelAnimationFrame(ganttScrollRafRef.current);
      }
    };
  }, []);

  const handleGanttScrollAll = useCallback(() => {
    handleGanttScroll();
    const gantt = ganttBodyRef.current;
    if (!gantt) return;
    if (ganttScrollRafRef.current !== null) return;
    ganttScrollRafRef.current = window.requestAnimationFrame(() => {
      ganttScrollRafRef.current = null;
      setGanttScrollLeft((prev) =>
        prev === gantt.scrollLeft ? prev : gantt.scrollLeft
      );
      setGanttViewportWidth((prev) =>
        prev === gantt.clientWidth ? prev : gantt.clientWidth
      );
    });
  }, [handleGanttScroll]);

  // ── Right-click / middle-click drag to pan the Gantt horizontally ──
  // Uses pointer events so it works on touch-enabled stylus devices too.
  // We capture the pointer so fast drags don't lose tracking when the
  // cursor briefly leaves the element. The context-menu is suppressed
  // only when a meaningful drag occurred (>4px) so right-click → context
  // menu on bars still works normally when the user just clicks.
  const ganttPanRef = useRef<{
    pointerId: number;
    button: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    dragged: boolean;
  } | null>(null);
  const ganttSuppressContextMenuRef = useRef(false);

  const handleGanttPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isTaskBar = Boolean(target.closest("[data-gantt-bar='true']"));
    const isFormControl = Boolean(
      target.closest("button,input,select,textarea,[contenteditable='true']")
    );
    const wantsMarquee =
      (e.ctrlKey || e.metaKey) &&
      ((e.button === 0 && !isTaskBar) || e.button === 2);
    const gantt = ganttBodyRef.current;
    if (!gantt) return;

    if (wantsMarquee) {
      const rect = gantt.getBoundingClientRect();
      const nextMarquee: GanttMarquee = {
        pointerId: e.pointerId,
        button: e.button,
        startX: e.clientX - rect.left + gantt.scrollLeft,
        startY: e.clientY - rect.top + gantt.scrollTop,
        currentX: e.clientX - rect.left + gantt.scrollLeft,
        currentY: e.clientY - rect.top + gantt.scrollTop,
      };
      e.preventDefault();
      ganttMarqueeRef.current = nextMarquee;
      setGanttMarquee(nextMarquee);
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      (e.currentTarget as HTMLDivElement).style.cursor = "crosshair";
      return;
    }

    const canPanWithLeft = e.button === 0 && !isTaskBar && !isFormControl;
    const canPanWithMiddleOrRight = e.button === 1 || e.button === 2;
    if (!canPanWithLeft && !canPanWithMiddleOrRight) return;

    if (selectedTaskUids.length > 0 && !isTaskBar) {
      clearSelectedTasks();
    }

    e.preventDefault();
    ganttPanRef.current = {
      pointerId: e.pointerId,
      button: e.button,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: gantt.scrollLeft,
      startScrollTop: gantt.scrollTop,
      dragged: false,
    };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    (e.currentTarget as HTMLDivElement).style.cursor = "grabbing";
    (e.currentTarget as HTMLDivElement).classList.add("is-panning");
  }, [clearSelectedTasks, selectedTaskUids.length]);

  const handleGanttPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const marquee = ganttMarqueeRef.current;
    if (marquee && marquee.pointerId === e.pointerId) {
      const gantt = ganttBodyRef.current;
      if (!gantt) return;
      const rect = gantt.getBoundingClientRect();
      const nextMarquee = {
        ...marquee,
        currentX: e.clientX - rect.left + gantt.scrollLeft,
        currentY: e.clientY - rect.top + gantt.scrollTop,
      };
      ganttMarqueeRef.current = nextMarquee;
      setGanttMarquee(nextMarquee);
      return;
    }

    const pan = ganttPanRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    e.preventDefault();
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) pan.dragged = true;
    const gantt = ganttBodyRef.current;
    if (gantt) {
      gantt.scrollLeft = pan.startScrollLeft - dx;
      gantt.scrollTop = pan.startScrollTop - dy;
    }
  }, []);

  const handleGanttPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const marquee = ganttMarqueeRef.current;
    if (marquee && marquee.pointerId === e.pointerId) {
      const left = Math.min(marquee.startX, marquee.currentX);
      const right = Math.max(marquee.startX, marquee.currentX);
      const top = Math.min(marquee.startY, marquee.currentY);
      const bottom = Math.max(marquee.startY, marquee.currentY);
      const isRealMarquee =
        Math.abs(marquee.currentX - marquee.startX) > 4 ||
        Math.abs(marquee.currentY - marquee.startY) > 4;
      if (!isRealMarquee) {
        ganttMarqueeRef.current = null;
        setGanttMarquee(null);
        (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
        (e.currentTarget as HTMLDivElement).style.cursor = "";
        if (marquee.button === 2) {
          ganttSuppressContextMenuRef.current = true;
        }
        return;
      }
      const marqueePxPerDay = ZOOM_CONFIGS[timescale].pxPerDay;
      const marqueeDateRangeTasks = [
        ...flatRows.map((row) => ({
          start_at: row.task.start_at,
          finish_at: row.task.finish_at,
        })),
        ...(showBaseline
          ? (baselineSnapshot?.tasks ?? [])
              .filter((baselineTask) =>
                flatRows.some(
                  (row) => row.task.task_uid === baselineTask.task_uid
                )
              )
              .map((baselineTask) => ({
                start_at: baselineTask.baseline_start,
                finish_at: baselineTask.baseline_finish,
              }))
          : []),
      ];
      const marqueeDateRange = computeDateRange(
        new Date(projectStartDate),
        marqueeDateRangeTasks,
        marqueePxPerDay
      );
      const selectedUids = flatRows
        .filter((row, index) => {
          if (
            row.hasChildren ||
            row.task.is_summary ||
            row.task.is_milestone ||
            !row.task.start_at ||
            !row.task.finish_at
          ) {
            return false;
          }
          const rowTop = index * ROW_HEIGHT;
          const rowBottom = rowTop + ROW_HEIGHT;
          if (rowBottom < top || rowTop > bottom) return false;

          const barLeft = dateToX(
            new Date(row.task.start_at),
            marqueeDateRange.refStart,
            marqueePxPerDay
          );
          const barRight = dateToX(
            new Date(row.task.finish_at),
            marqueeDateRange.refStart,
            marqueePxPerDay
          );
          return barRight >= left && barLeft <= right;
        })
        .map((row) => row.task.task_uid);

      clearSelectedTasks();
      if (selectedUids.length > 0) {
        checkTasks(selectedUids);
        selectedTaskUidRef.current = selectedUids[selectedUids.length - 1];
        selectTask(selectedUids[selectedUids.length - 1]);
      }

      ganttMarqueeRef.current = null;
      setGanttMarquee(null);
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
      (e.currentTarget as HTMLDivElement).style.cursor = "";
      if (marquee.button === 2) {
        ganttSuppressContextMenuRef.current = true;
      }
      return;
    }

    const pan = ganttPanRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    (e.currentTarget as HTMLDivElement).style.cursor = "";
    (e.currentTarget as HTMLDivElement).classList.remove("is-panning");
    if (pan.dragged && pan.button === 2) {
      ganttSuppressContextMenuRef.current = true;
    }
    ganttPanRef.current = null;
  }, [
    checkTasks,
    clearSelectedTasks,
    baselineSnapshot,
    flatRows,
    projectStartDate,
    selectTask,
    showBaseline,
    timescale,
  ]);

  const handleGanttPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const currentTarget = e.currentTarget as HTMLDivElement;
      if (ganttMarqueeRef.current?.pointerId === e.pointerId) {
        ganttMarqueeRef.current = null;
        setGanttMarquee(null);
      }
      if (ganttPanRef.current?.pointerId === e.pointerId) {
        ganttPanRef.current = null;
      }
      currentTarget.classList.remove("is-panning");
      currentTarget.style.cursor = "";
    },
    []
  );

  const handleGanttContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Only suppress browser context menu when a real drag occurred —
    // a plain right-click (no drag) still shows the native menu.
    if (ganttSuppressContextMenuRef.current) {
      e.preventDefault();
      ganttSuppressContextMenuRef.current = false;
    }
  }, []);

  // ── Mouse-wheel zoom on the Gantt timeline ────────────────────
  // Scrolling the wheel while pointer is over the Gantt cycles the
  // timescale (quarter ↔ month ↔ week ↔ day). Hold Ctrl/Cmd for the
  // same effect with a more obvious "zoom" intent. We *throttle* via
  // a small lockout so a single wheel flick doesn't skip multiple
  // levels — feels like Excel/Google Sheets ctrl-wheel zoom.
  const wheelLockUntilRef = useRef<number>(0);
  const ZOOM_LEVELS = useMemo<TimescaleLevel[]>(
    () => ["quarter", "month", "week", "day"],
    []
  );
  const handleGanttWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      // Plain vertical wheel = scroll the rows (default browser
      // behaviour). We only intercept when the user signals zoom intent
      // OR when they're scrolling horizontally with Shift held — the
      // latter is the standard browser horizontal scroll, leave it.
      const wantsZoom = e.ctrlKey || e.metaKey || e.altKey;
      if (!wantsZoom) return;

      // Some trackpads emit microscopic deltas; ignore those.
      const dy = e.deltaY;
      if (Math.abs(dy) < 2) return;

      const now = Date.now();
      if (now < wheelLockUntilRef.current) {
        e.preventDefault();
        return;
      }
      wheelLockUntilRef.current = now + 180; // ~5 zoom steps/sec max

      e.preventDefault();
      const idx = ZOOM_LEVELS.indexOf(timescale);
      // dy < 0 → wheel up → zoom IN (more detail). dy > 0 → zoom OUT.
      const nextIdx =
        dy < 0
          ? Math.min(ZOOM_LEVELS.length - 1, idx + 1)
          : Math.max(0, idx - 1);
      if (nextIdx !== idx) setTimescale(ZOOM_LEVELS[nextIdx]);
    },
    [ZOOM_LEVELS, timescale, setTimescale]
  );

  // ── Column widths ──────────────────────────────────────────
  const [columnWidths, setColumnWidths] = useState<Record<ColumnField, number>>(
    () => {
      const map = {} as Record<ColumnField, number>;
      for (const c of GRID_COLUMNS) map[c.field] = c.width;
      return map;
    }
  );

  const resizeColumn = useCallback((field: ColumnField, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [field]: width }));
  }, []);

  const totalGridWidth = useMemo(
    () =>
      visibleColumns.reduce(
        (sum, c) => sum + (columnWidths[c.field] ?? c.width),
        0
      ),
    [columnWidths, visibleColumns]
  );

  // ── Editing state ──────────────────────────────────────────
  // `seedKey` carries the printable character that opened the editor
  // when the user used Excel-style type-to-edit. Null = normal F2/Enter
  // edit that keeps the existing cell value.
  const [editing, setEditing] = useState<{
    taskUid: string;
    field: ColumnField;
    seedKey?: string | null;
  } | null>(null);

  // ── Focused cell (Excel-style spreadsheet navigation) ────
  // Tracks which COLUMN within the selected row is the keyboard focus.
  // Defaults to 'name' so Enter / F2 immediately starts editing the most
  // common field. Tab / Shift+Tab and Alt+Arrows move the focus across
  // columns. The focused cell gets a teal outline in the grid (see
  // `GridRow`'s `focusedField` prop) so the user can see exactly which
  // cell they're about to edit, just like a spreadsheet.
  const [focusedField, setFocusedField] = useState<ColumnField>("name");
  const [keyboardTaskUid, setKeyboardTaskUid] = useState<string | null>(null);
  const selectedTaskUidRef = useRef<string | null>(selectedTaskUid);
  const focusedFieldRef = useRef<ColumnField>("name");
  const keyboardSelectionTimerRef = useRef<number | null>(null);
  const keyboardPaintRafRef = useRef<number | null>(null);
  const keyboardVisualRef = useRef<{ taskUid: string | null; field: ColumnField | null }>({
    taskUid: null,
    field: null,
  });

  useEffect(() => {
    if (!keyboardTaskUid) {
      selectedTaskUidRef.current = selectedTaskUid;
    }
  }, [keyboardTaskUid, selectedTaskUid]);

  useEffect(() => {
    focusedFieldRef.current = focusedField;
  }, [focusedField]);

  useEffect(() => {
    return () => {
      if (keyboardSelectionTimerRef.current) {
        window.clearTimeout(keyboardSelectionTimerRef.current);
      }
      if (keyboardPaintRafRef.current !== null) {
        window.cancelAnimationFrame(keyboardPaintRafRef.current);
      }
      gridBodyRef.current?.classList.remove("is-suppressing-cell-ring");
      if (navQueueFrameRef.current !== null) {
        window.cancelAnimationFrame(navQueueFrameRef.current);
      }
      if (fieldQueueFrameRef.current !== null) {
        window.cancelAnimationFrame(fieldQueueFrameRef.current);
      }
      if (idleFocusTimerRef.current) {
        window.clearTimeout(idleFocusTimerRef.current);
      }
    };
  }, []);

  // ── Frame-paced navigation queue ───────────────────────────
  // Each arrow keydown enqueues a signed step (+1 down, −1 up).
  // A single requestAnimationFrame loop drains the queue ONE step
  // per frame, so the highlight visibly visits every intermediate
  // row at exactly the screen refresh rate. If the OS auto-repeat
  // is faster than 60Hz, extra events queue up but the visual still
  // shows every cell — no skipping. If it's slower, the queue
  // empties between events and we just paint each one as it arrives.
  const navQueueRef = useRef(0);
  const navQueueFrameRef = useRef<number | null>(null);
  // While the user is actively holding an arrow key the cell-focus
  // ring is hidden — the user reported it "looks bad and messy"
  // during fast traversal. This timer fires after a short idle
  // (~140 ms, ~5× the OS auto-repeat period) and then re-paints the
  // ring on the now-current cell so the user can see exactly where
  // they landed.
  const idleFocusTimerRef = useRef<number | null>(null);
  const isNavigatingRef = useRef(false);

  useEffect(() => {
    if (keyboardTaskUid && !rowIndexMap.has(keyboardTaskUid)) {
      setKeyboardTaskUid(null);
    }
  }, [keyboardTaskUid, rowIndexMap]);

  const syncKeyboardSelection = useCallback(
    (taskUid: string) => {
      if (keyboardSelectionTimerRef.current) {
        window.clearTimeout(keyboardSelectionTimerRef.current);
      }
      keyboardSelectionTimerRef.current = window.setTimeout(() => {
        keyboardSelectionTimerRef.current = null;
        selectTask(taskUid);
        setKeyboardTaskUid(null);
      }, 90);
    },
    [selectTask]
  );

  const selectTaskNow = useCallback(
    (taskUid: string | null) => {
      if (keyboardSelectionTimerRef.current) {
        window.clearTimeout(keyboardSelectionTimerRef.current);
        keyboardSelectionTimerRef.current = null;
      }
      selectedTaskUidRef.current = taskUid;
      setKeyboardTaskUid(null);
      selectTask(taskUid);
    },
    [selectTask]
  );

  const activeGridTaskUid = keyboardTaskUid ?? selectedTaskUid;

  const paintKeyboardFocus = useCallback(
    (
      taskUid: string | null = selectedTaskUidRef.current,
      field: ColumnField = focusedFieldRef.current,
      // When `false` (used during a fast hold), only the row backdrop
      // is painted — the per-cell teal outline ring is intentionally
      // omitted because it visually flashes and "looks messy" when
      // moving fast. The ring is restored after the user pauses for
      // ~140 ms via the idle timer below.
      paintCellRing = true
    ) => {
      const grid = gridBodyRef.current;
      const gantt = ganttBodyRef.current;
      const previous = keyboardVisualRef.current;

      // Strip the previous frame's classes from BOTH panes — grid row,
      // grid cell, AND the matching gantt-side bar wrapper. Without
      // updating the gantt side here the user sees the grid highlight
      // glide while the gantt selection stays stuck on the old row
      // (the desync visible in the user's video).
      if (previous.taskUid && previous.taskUid !== taskUid) {
        if (grid) {
          const prevRow = grid.querySelector<HTMLElement>(
            `[data-task-uid="${cssEscape(previous.taskUid)}"]`
          );
          if (prevRow) {
            prevRow.classList.remove("is-kbd-selected");
            prevRow
              .querySelectorAll<HTMLElement>(".is-kbd-focused")
              .forEach((el) => el.classList.remove("is-kbd-focused"));
          }
        }
        if (gantt) {
          const prevBar = gantt.querySelector<HTMLElement>(
            `[data-gantt-task-uid="${cssEscape(previous.taskUid)}"]`
          );
          if (prevBar) prevBar.classList.remove("is-kbd-selected");
        }
      } else if (grid && previous.taskUid && previous.field && previous.field !== field) {
        // Same row, different focused cell — only swap the cell ring.
        const prevRow = grid.querySelector<HTMLElement>(
          `[data-task-uid="${cssEscape(previous.taskUid)}"]`
        );
        if (prevRow) {
          const prevCell = prevRow.querySelector<HTMLElement>(
            `[data-field="${cssEscape(previous.field)}"]`
          );
          if (prevCell) prevCell.classList.remove("is-kbd-focused");
        }
      }

      if (!taskUid) {
        keyboardVisualRef.current = { taskUid: null, field: null };
        return false;
      }

      // Paint the new selection on both panes.
      let painted = false;
      if (grid) {
        const rowEl = grid.querySelector<HTMLElement>(
          `[data-task-uid="${cssEscape(taskUid)}"]`
        );
        if (rowEl) {
          rowEl.classList.add("is-kbd-selected");
          if (paintCellRing) {
            const nextCell = rowEl.querySelector<HTMLElement>(
              `[data-field="${cssEscape(field)}"]`
            );
            if (nextCell) nextCell.classList.add("is-kbd-focused");
          }
          painted = true;
        }
      }
      if (gantt) {
        const barEl = gantt.querySelector<HTMLElement>(
          `[data-gantt-task-uid="${cssEscape(taskUid)}"]`
        );
        if (barEl) {
          barEl.classList.add("is-kbd-selected");
          painted = true;
        }
      }

      keyboardVisualRef.current = { taskUid, field };
      return painted;
    },
    []
  );

  const scheduleKeyboardPaint = useCallback(
    (taskUid: string | null = selectedTaskUidRef.current, field: ColumnField = focusedFieldRef.current) => {
      if (keyboardPaintRafRef.current !== null) {
        window.cancelAnimationFrame(keyboardPaintRafRef.current);
      }
      keyboardPaintRafRef.current = window.requestAnimationFrame(() => {
        keyboardPaintRafRef.current = window.requestAnimationFrame(() => {
          keyboardPaintRafRef.current = null;
          paintKeyboardFocus(taskUid, field);
        });
      });
    },
    [paintKeyboardFocus]
  );

  // Once React commits the keyboard-selected row (via the 90ms debounce
  // in `syncKeyboardSelection`), the React-driven `isSelected` prop will
  // paint the highlight on the row. Strip the DOM-direct classes from
  // every grid row so we don't end up double-highlighting (or worse,
  // leaving an orphan highlight on a row whose data has shifted under
  // the virtualizer).
  useEffect(() => {
    const grid = gridBodyRef.current;
    const gantt = ganttBodyRef.current;
    if (grid) {
      grid.classList.remove("is-suppressing-cell-ring");
      grid
        .querySelectorAll<HTMLElement>(".is-kbd-selected")
        .forEach((el) => el.classList.remove("is-kbd-selected"));
      grid
        .querySelectorAll<HTMLElement>(".is-kbd-focused")
        .forEach((el) => {
          const row = el.closest<HTMLElement>("[data-task-uid]");
          const isActiveCell =
            row?.dataset.taskUid === activeGridTaskUid &&
            el.dataset.field === focusedField;
          if (!isActiveCell) el.classList.remove("is-kbd-focused");
        });
    }
    // Strip the gantt-side DOM-direct class too — otherwise after the
    // React commit the gantt would briefly show two overlapping
    // selection backdrops (the React `var(--sched-selected)` and the
    // CSS-rule one) until the next key press.
    if (gantt) {
      gantt
        .querySelectorAll<HTMLElement>(".is-kbd-selected")
        .forEach((el) => el.classList.remove("is-kbd-selected"));
    }
    keyboardVisualRef.current = { taskUid: null, field: null };
  }, [activeGridTaskUid, focusedField]);

  const revealGridField = useCallback(
    (field: ColumnField, behavior: ScrollBehavior = "auto") => {
      const grid = gridBodyRef.current;
      if (!grid) return;
      let left = 32; // checkbox column
      for (const col of visibleColumns) {
        const width = columnWidths[col.field] ?? col.width;
        if (col.field === field) {
          const right = left + width;
          const padding = 16;
          if (left < grid.scrollLeft + padding) {
            grid.scrollTo({ left: Math.max(0, left - padding), behavior });
          } else if (right > grid.scrollLeft + grid.clientWidth - padding) {
            grid.scrollTo({
              left: right - grid.clientWidth + padding,
              behavior,
            });
          }
          return;
        }
        left += width;
      }
    },
    [columnWidths, visibleColumns]
  );

  // ── Idle-restored cell-focus ring ──────────────────────────
  // While the queue is draining (i.e. user is holding an arrow key)
  // we paint only the row backdrop. Once the queue empties AND the
  // user has been still for ~140 ms, this fires and:
  //   (a) re-paints the teal cell-focus ring on the now-stable cell
  //       (DOM-direct, instant);
  //   (b) commits the latest field & task to React state so panels
  //       (Task Details, etc.) update with the cell the user landed
  //       on. Both happen in the SAME tick so React's inline-style
  //       ring and our DOM-direct ring don't fight each other.
  const armIdleFocusRing = useCallback(() => {
    if (idleFocusTimerRef.current) {
      window.clearTimeout(idleFocusTimerRef.current);
    }
    idleFocusTimerRef.current = window.setTimeout(() => {
      idleFocusTimerRef.current = null;
      isNavigatingRef.current = false;
      gridBodyRef.current?.classList.remove("is-suppressing-cell-ring");
      paintKeyboardFocus(
        selectedTaskUidRef.current,
        focusedFieldRef.current,
        true /* paintCellRing */
      );
      // Commit the React state for the field we landed on. Done here
      // (not per-frame inside the drain) so React doesn't repaint the
      // ring strobing through transit cells.
      setFocusedField((prev) =>
        prev === focusedFieldRef.current ? prev : focusedFieldRef.current
      );
    }, 140);
  }, [paintKeyboardFocus]);

  // Column navigation (Left/Right). Same frame-paced queue as row
  // navigation so holding ←/→ visibly walks through every column at
  // the screen refresh rate. The teal cell-focus ring is suppressed
  // while the queue is draining (it would strobe across columns) and
  // re-painted on the final cell after the idle timer fires.
  const focusedFieldCommitRafRef = useRef<number | null>(null);
  const fieldQueueRef = useRef(0);
  const fieldQueueFrameRef = useRef<number | null>(null);

  const drainFieldQueue = useCallback(() => {
    fieldQueueFrameRef.current = null;
    if (!selectedTaskUidRef.current || visibleColumns.length === 0 || fieldQueueRef.current === 0) {
      armIdleFocusRing();
      return;
    }
    const direction = fieldQueueRef.current > 0 ? 1 : -1;
    fieldQueueRef.current -= direction;

    const currentIndex = Math.max(
      0,
      visibleColumns.findIndex((c) => c.field === focusedFieldRef.current)
    );
    const nextIndex = Math.max(
      0,
      Math.min(visibleColumns.length - 1, currentIndex + direction)
    );
    const nextField = visibleColumns[nextIndex]?.field;
    if (!nextField) {
      armIdleFocusRing();
      return;
    }
    focusedFieldRef.current = nextField;
    // Repaint the row-level highlight only — no per-cell ring during
    // the drain (the user explicitly asked for the ring to appear
    // only when stopped).
    paintKeyboardFocus(selectedTaskUidRef.current, nextField, /*paintCellRing*/ false);
    revealGridField(nextField);

    // IMPORTANT: do NOT call setFocusedField here. React's
    // `focusedField` state drives an inline `boxShadow`/`background`
    // on the GridRow cell — if we commit per frame, React paints the
    // blue ring via inline style on every step, which overrides our
    // DOM-direct .is-kbd-focused removal and the user sees the ring
    // strobe back and forth between cells. Defer the React commit
    // until `armIdleFocusRing` fires after the drain ends.

    if (fieldQueueRef.current !== 0) {
      fieldQueueFrameRef.current = window.requestAnimationFrame(drainFieldQueue);
    } else {
      armIdleFocusRing();
    }
  }, [armIdleFocusRing, paintKeyboardFocus, revealGridField, visibleColumns]);

  const moveFocusedField = useCallback(
    (delta: number) => {
      if (!selectedTaskUidRef.current || visibleColumns.length === 0) return;
      gridBodyRef.current?.classList.add("is-suppressing-cell-ring");
      // First step of a hold — clear any visible focus ring so the
      // drain doesn't strobe through cells.
      if (!isNavigatingRef.current) {
        const grid = gridBodyRef.current;
        if (grid) {
          grid.classList.add("is-suppressing-cell-ring");
          grid
            .querySelectorAll<HTMLElement>(".is-kbd-focused")
            .forEach((el) => el.classList.remove("is-kbd-focused"));
        }
        isNavigatingRef.current = true;
      }
      if (idleFocusTimerRef.current) {
        window.clearTimeout(idleFocusTimerRef.current);
        idleFocusTimerRef.current = null;
      }
      fieldQueueRef.current += delta;
      if (fieldQueueFrameRef.current === null) {
        fieldQueueFrameRef.current = window.requestAnimationFrame(drainFieldQueue);
      }
    },
    [drainFieldQueue, visibleColumns.length]
  );

  const revealGridRow = useCallback((index: number) => {
    const gantt = ganttBodyRef.current;
    if (!gantt) return false;

    const rowTop = index * ROW_HEIGHT;
    const rowBottom = rowTop + ROW_HEIGHT;
    const viewportTop = gantt.scrollTop;
    const viewportBottom = viewportTop + gantt.clientHeight;
    const edgeBuffer = ROW_HEIGHT * 2;

    let nextTop = viewportTop;
    if (rowTop < viewportTop + edgeBuffer) {
      nextTop = Math.max(0, rowTop - edgeBuffer);
    } else if (rowBottom > viewportBottom - edgeBuffer) {
      nextTop = rowBottom - gantt.clientHeight + edgeBuffer;
    }

    if (nextTop !== viewportTop) {
      gantt.scrollTop = nextTop;
      if (gridBodyRef.current) {
        gridBodyRef.current.scrollTop = nextTop;
      }
      return true;
    }
    return false;
  }, []);

  // ── Frame-paced row navigation ─────────────────────────────
  // `enqueueRowMove(±1)` pushes a step into navQueueRef and starts
  // a rAF loop that drains exactly one step per frame. Holding the
  // arrow key fires keydowns at OS auto-repeat (~30 Hz); the queue
  // ensures we paint every intermediate row at the screen's refresh
  // rate so the highlight visibly walks through each cell instead of
  // teleporting / skipping. The cell-focus ring stays hidden during
  // the drain — only the row backdrop animates — and is restored by
  // `armIdleFocusRing` after the user pauses.
  const drainNavQueue = useCallback(() => {
    navQueueFrameRef.current = null;
    const grid = gridBodyRef.current;
    if (!grid || flatRows.length === 0 || navQueueRef.current === 0) {
      isNavigatingRef.current = false;
      armIdleFocusRing();
      return;
    }

    const direction = navQueueRef.current > 0 ? 1 : -1;
    navQueueRef.current -= direction;

    const currentUid = selectedTaskUidRef.current;
    const currentIdx = currentUid ? rowIndexMap.get(currentUid) ?? -1 : -1;
    const startIdx = currentIdx < 0 ? (direction > 0 ? -1 : flatRows.length) : currentIdx;
    const nextIdx = Math.max(0, Math.min(flatRows.length - 1, startIdx + direction));
    const target = flatRows[nextIdx];
    if (!target) {
      isNavigatingRef.current = false;
      armIdleFocusRing();
      return;
    }

    const nextUid = target.task.task_uid;
    selectedTaskUidRef.current = nextUid;
    // Row backdrop only — NO cell ring. The ring would strobe
    // distractingly during a fast hold.
    paintKeyboardFocus(nextUid, focusedFieldRef.current, /*paintCellRing*/ false);
    revealGridRow(nextIdx);
    syncKeyboardSelection(nextUid);

    if (navQueueRef.current !== 0) {
      navQueueFrameRef.current = window.requestAnimationFrame(drainNavQueue);
    } else {
      // Queue drained — wait for idle, then bring back the ring.
      isNavigatingRef.current = false;
      armIdleFocusRing();
    }
  }, [
    armIdleFocusRing,
    flatRows,
    paintKeyboardFocus,
    revealGridRow,
    rowIndexMap,
    syncKeyboardSelection,
  ]);

  const enqueueRowMove = useCallback(
    (direction: number) => {
      if (flatRows.length === 0) return;
      // Hide the cell ring immediately on the FIRST keydown of a hold
      // so the user never sees it strobe between rows. The ring will
      // come back via `armIdleFocusRing` once the queue drains.
      if (!isNavigatingRef.current) {
        const grid = gridBodyRef.current;
        if (grid) {
          grid
            .querySelectorAll<HTMLElement>(".is-kbd-focused")
            .forEach((el) => el.classList.remove("is-kbd-focused"));
        }
        isNavigatingRef.current = true;
      }
      // Cancel any pending idle restore — we're moving again.
      if (idleFocusTimerRef.current) {
        window.clearTimeout(idleFocusTimerRef.current);
        idleFocusTimerRef.current = null;
      }
      navQueueRef.current += direction;
      if (navQueueFrameRef.current === null) {
        navQueueFrameRef.current = window.requestAnimationFrame(drainNavQueue);
      }
    },
    [drainNavQueue, flatRows.length]
  );

  const commitEdit = useCallback(
    (taskUid: string, field: ColumnField, rawValue: string) => {
      // Snapshot for undo
      const task = taskMap.get(taskUid);

      // Excel-style: after Enter commits the cell, move selection to the
      // row below and keep the same focused column. Lets the user blast
      // through a column of cells: type → Enter → type → Enter → ...
      const finishEdit = () => {
        setEditing(null);
        const idx = rowIndexMap.get(taskUid) ?? -1;
        const next = flatRows[idx + 1];
        if (next) {
          selectedTaskUidRef.current = next.task.task_uid;
          selectTaskNow(next.task.task_uid);
        }
      };

      switch (field) {
        case "name":
          finishEdit();
          if (task) {
            pushUndo({
              type: "edit",
              description: `Rename "${task.name}" → "${rawValue.trim()}"`,
              before: { taskUid, field, value: task.name },
              after: { taskUid, field, value: rawValue.trim() },
            });
          }
          updateTaskMutation.mutate({
            taskUid,
            patch: { name: rawValue.trim() },
          });
          break;
        case "duration": {
          const { minutes, error } = parseDuration(rawValue, effectiveHoursPerDay);
          if (error || minutes === null) return;
          finishEdit();
          if (task) {
            pushUndo({
              type: "edit",
              description: `Duration change`,
              before: { taskUid, field, value: task.duration_minutes },
              after: { taskUid, field, value: minutes },
            });
          }
          updateTaskMutation.mutate({
            taskUid,
            patch: { duration_minutes: minutes },
          });
          break;
        }
        case "start": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          finishEdit();
          if (task) {
            pushUndo({
              type: "edit",
              description: `Start date change`,
              before: { taskUid, field, value: task.start_at },
              after: { taskUid, field, value: date?.toISOString() ?? null },
            });
          }
          if (date) {
            toast.warning("Start constraint applied", {
              description:
                "Direct start edits use SNET and can override dependency logic.",
            });
          }
          updateTaskMutation.mutate({
            taskUid,
            patch: {
              start_at: date ? date.toISOString() : null,
              constraint_type: date ? "SNET" : "ASAP",
              constraint_date: date ? date.toISOString() : null,
            },
          });
          break;
        }
        case "finish": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          finishEdit();
          if (date) {
            toast.warning("Finish constraint applied", {
              description:
                "Direct finish edits use FNET and can override dependency logic.",
            });
          }
          updateTaskMutation.mutate({
            taskUid,
            patch: {
              finish_at: date ? date.toISOString() : null,
              constraint_type: date ? "FNET" : "ASAP",
              constraint_date: date ? date.toISOString() : null,
            },
          });
          break;
        }
        case "deadline": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { deadline: date ? date.toISOString() : null },
          });
          break;
        }
        case "actual_start": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { actual_start: date ? date.toISOString() : null },
          });
          break;
        }
        case "actual_finish": {
          const { date, error } = parseGridDate(rawValue);
          if (error) return;
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { actual_finish: date ? date.toISOString() : null },
          });
          break;
        }
        case "remaining_duration": {
          const { minutes, error } = parseDuration(rawValue, effectiveHoursPerDay);
          if (error || minutes === null) return;
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { remaining_minutes: minutes },
          });
          break;
        }
        case "predecessors": {
          const trimmed = rawValue.trim();
          const parsed = trimmed
            ? parsePredecessorString(trimmed)
            : { predecessors: [], errors: [] as string[] };
          if (parsed.errors.length > 0) {
            toast.error("Invalid predecessor format", {
              description: parsed.errors[0],
            });
            return;
          }
          if (task) {
            const selfPred = parsed.predecessors.find(
              (pred) => pred.display_id === task.display_id
            );
            if (selfPred) {
              toast.error("A task cannot depend on itself", {
                description: `Task ${task.display_id} cannot be its own predecessor.`,
              });
              return;
            }
          }
          const missingPred = parsed.predecessors.find(
            (pred) =>
              !tasks.some(
                (candidate) =>
                  !candidate.archived_at && candidate.display_id === pred.display_id
              )
          );
          if (missingPred) {
            toast.error("Predecessor task not found", {
              description: `Task ID ${missingPred.display_id} does not exist in this schedule.`,
            });
            return;
          }
          finishEdit();
          updatePredsMutation.mutate({ taskUid, predecessors: rawValue });
          break;
        }
        case "percent_complete": {
          const n = Number(rawValue.replace("%", ""));
          if (isNaN(n)) return;
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { percent_complete: Math.max(0, Math.min(100, n)) },
          });
          break;
        }
        case "area":
        case "trade":
        case "zone":
        case "building":
        case "level_floor":
        case "work_package":
        case "responsible_company":
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { [field]: rawValue.trim() || null } as TaskUpdate,
          });
          break;
        case "is_long_lead":
        case "is_permit_inspection":
        case "weekend_work_override":
          finishEdit();
          updateTaskMutation.mutate({
            taskUid,
            patch: { [field]: parseBooleanEdit(rawValue) } as TaskUpdate,
          });
          break;
        case "successors":
        case "relationship_summary":
        case "critical":
        case "total_float":
        case "free_float":
        case "start_variance":
        case "finish_variance":
          break;
      }
    },
    [
      updateTaskMutation,
      updatePredsMutation,
      effectiveHoursPerDay,
      taskMap,
      tasks,
      pushUndo,
      flatRows,
      rowIndexMap,
      selectTaskNow,
    ]
  );

  // ── Gantt date range ───────────────────────────────────────
  const zoomConfig = ZOOM_CONFIGS[timescale];
  const pxPerDay = zoomConfig.pxPerDay;

  const dateRangeTasks = useMemo(
    () => [
      ...flatRows.map((row) => ({
        start_at: row.task.start_at,
        finish_at: row.task.finish_at,
      })),
      ...(showBaseline
        ? (baselineSnapshot?.tasks ?? [])
            .filter((baselineTask) =>
              flatRows.some((row) => row.task.task_uid === baselineTask.task_uid)
            )
            .map((baselineTask) => ({
              start_at: baselineTask.baseline_start,
              finish_at: baselineTask.baseline_finish,
            }))
        : []),
    ],
    [flatRows, baselineSnapshot, showBaseline]
  );

  const dateRange = useMemo(
    () =>
      computeDateRange(new Date(projectStartDate), dateRangeTasks, pxPerDay),
    [projectStartDate, dateRangeTasks, pxPerDay]
  );

  const nonWorkingColumns = useMemo(
    () => generateNonWorkingColumns(dateRange, pxPerDay, effectiveDefaultCalendar),
    [dateRange, pxPerDay, effectiveDefaultCalendar]
  );

  // Today line position
  const todayX = useMemo(
    () => dateToX(new Date(), dateRange.refStart, pxPerDay),
    [dateRange, pxPerDay]
  );

  const scrollGanttToX = useCallback((x: number) => {
    const gantt = ganttBodyRef.current;
    if (!gantt) return;
    const target = Math.max(0, x - gantt.clientWidth * 0.25);
    gantt.scrollTo({ left: target, behavior: "smooth" });
  }, []);

  const scrollToToday = useCallback(() => {
    scrollGanttToX(todayX);
  }, [scrollGanttToX, todayX]);

  const selectAndRevealTask = useCallback(
    (taskUid: string, revealHorizontal = false) => {
      selectTaskNow(taskUid);
      if (!revealHorizontal) return;
      const task = taskMap.get(taskUid);
      const anchorDate = task?.start_at ?? task?.finish_at;
      if (anchorDate) {
        scrollGanttToX(
          dateToX(new Date(anchorDate), dateRange.refStart, pxPerDay)
        );
      }
    },
    [selectTaskNow, taskMap, dateRange, pxPerDay, scrollGanttToX]
  );

  // ── Gantt interaction (drag, resize, connect) ──────────────
  const handleGanttTaskSelect = useCallback(
    (taskUid: string, event?: ReactMouseEvent) => {
      if (event?.ctrlKey || event?.metaKey) {
        toggleTaskSelection(taskUid);
        selectTaskNow(taskUid);
        return;
      }
      selectAndRevealTask(taskUid, false);
    },
    [selectAndRevealTask, selectTaskNow, toggleTaskSelection]
  );

  const handleCommitMove = useCallback(
    (taskUid: string, newStartIso: string) => {
      const task = taskMap.get(taskUid);
      if (task) {
        pushUndo({
          type: "drag",
          description: `Move task "${task.name}"`,
          before: { taskUid, start_at: task.start_at },
          after: { taskUid, start_at: newStartIso },
        });
      }
      updateTaskMutation.mutate({
        taskUid,
        patch: {
          start_at: newStartIso,
          constraint_type: "SNET",
          constraint_date: newStartIso,
        },
      });
    },
    [taskMap, updateTaskMutation, pushUndo]
  );

  const handleCommitMoveMany = useCallback(
    (moves: { taskUid: string; newStartIso: string }[]) => {
      const validMoves = moves.filter((move) => {
        const task = taskMap.get(move.taskUid);
        return task && !task.is_summary && !task.is_milestone;
      });
      if (validMoves.length === 0) return;
      if (validMoves.length === 1) {
        handleCommitMove(validMoves[0].taskUid, validMoves[0].newStartIso);
        clearSelectedTasks();
        return;
      }

      pushUndo({
        type: "bulk-drag",
        description: `Move ${validMoves.length} tasks`,
        before: validMoves.map((move) => ({
          taskUid: move.taskUid,
          start_at: taskMap.get(move.taskUid)?.start_at ?? null,
        })),
        after: validMoves.map((move) => ({
          taskUid: move.taskUid,
          start_at: move.newStartIso,
        })),
      });

      bulkMoveTasksMutation.mutate(
        validMoves.map((move) => ({
          task_uid: move.taskUid,
          start_at: move.newStartIso,
        })),
        { onSettled: () => clearSelectedTasks() }
      );
    },
    [bulkMoveTasksMutation, clearSelectedTasks, handleCommitMove, pushUndo, taskMap]
  );

  const handleCommitResize = useCallback(
    (
      taskUid: string,
      patch: { start_at?: string; duration_minutes?: number }
    ) => {
      const task = taskMap.get(taskUid);
      if (task) {
        pushUndo({
          type: "resize",
          description: `Resize task "${task.name}"`,
          before: {
            taskUid,
            start_at: task.start_at,
            duration_minutes: task.duration_minutes,
          },
          after: { taskUid, ...patch },
        });
      }
      const fullPatch: Record<string, unknown> = { ...patch };
      if (patch.start_at) {
        fullPatch.constraint_type = "SNET";
        fullPatch.constraint_date = patch.start_at;
      }
      updateTaskMutation.mutate({ taskUid, patch: fullPatch as any });
    },
    [taskMap, updateTaskMutation, pushUndo]
  );

  const handleCommitLink = useCallback(
    (predUid: string, succUid: string, linkType: LinkType) => {
      pushUndo({
        type: "link-create",
        description: `Create ${linkType} link`,
        before: null,
        after: { predUid, succUid, linkType },
      });
      createDepMutation.mutate({
        predecessor_task_uid: predUid,
        successor_task_uid: succUid,
        link_type: linkType,
      });
    },
    [createDepMutation, pushUndo]
  );

  const {
    dragState,
    connectorDrag,
    isConnectorDragging,
    handleDragStart,
    handleConnectorDragStart,
    handleConnectorDrop,
  } = useGanttInteraction({
    taskMap,
    dateRange,
    pxPerDay,
    hoursPerDay: effectiveHoursPerDay,
    selectedTaskUids,
    onCommitMove: handleCommitMove,
    onCommitMoveMany: handleCommitMoveMany,
    onCommitResize: handleCommitResize,
    onCommitLink: handleCommitLink,
  });

  // ── Dependency context menu handlers ───────────────────────
  const handleDepContextMenu = useCallback(
    (dep: Dependency, x: number, y: number) => {
      setCtxMenu({ dep, x, y });
    },
    []
  );

  const handleDepChangeType = useCallback(
    (depId: string, linkType: LinkType) => {
      pushUndo({
        type: "dep-update",
        description: `Change dep type to ${linkType}`,
        before: { depId, link_type: ctxMenu?.dep.link_type },
        after: { depId, link_type: linkType },
      });
      updateDepMutation.mutate({ depId, patch: { link_type: linkType } });
    },
    [updateDepMutation, pushUndo, ctxMenu]
  );

  const handleDepChangeLag = useCallback(
    (depId: string, lagValue: number, lagUnit: LagUnit) => {
      updateDepMutation.mutate({
        depId,
        patch: { lag_value: lagValue, lag_unit: lagUnit },
      });
    },
    [updateDepMutation]
  );

  const handleDepDelete = useCallback(
    (depId: string) => {
      const dep = dependencies.find((d) => d.id === depId);
      if (dep) {
        pushUndo({
          type: "dep-delete",
          description: `Delete dependency`,
          before: dep,
          after: null,
        });
      }
      deleteDepMutation.mutate(depId);
    },
    [deleteDepMutation, dependencies, pushUndo]
  );

  // Dep panel update/delete handlers
  const handlePanelUpdateDep = useCallback(
    (
      depId: string,
      patch: { link_type?: LinkType; lag_value?: number; lag_unit?: LagUnit }
    ) => {
      updateDepMutation.mutate({ depId, patch });
    },
    [updateDepMutation]
  );

  const handlePanelDeleteDep = useCallback(
    (depId: string) => {
      deleteDepMutation.mutate(depId);
    },
    [deleteDepMutation]
  );

  const applyUndoEntry = useCallback(
    (entry: UndoEntry, direction: "undo" | "redo") => {
      const data = direction === "undo" ? entry.before : entry.after;

      switch (entry.type) {
        case "edit":
        case "drag":
        case "resize": {
          const snapshot = data as Record<string, unknown>;
          if (!snapshot?.taskUid) return;
          const taskUid = snapshot.taskUid as string;
          const patch: Record<string, unknown> = {};

          if ("start_at" in snapshot) patch.start_at = snapshot.start_at;
          if ("duration_minutes" in snapshot)
            patch.duration_minutes = snapshot.duration_minutes;
          if ("value" in snapshot && "field" in snapshot) {
            const field = snapshot.field as string;
            if (field === "name") patch.name = snapshot.value;
            else if (field === "duration")
              patch.duration_minutes = snapshot.value;
            else if (field === "start") {
              patch.start_at = snapshot.value;
              patch.constraint_type = snapshot.value ? "SNET" : "ASAP";
              patch.constraint_date = snapshot.value;
            }
          }

          if (Object.keys(patch).length > 0) {
            updateTaskMutation.mutate({ taskUid, patch: patch as any });
          }
          break;
        }

        case "bulk-drag": {
          const snapshots = Array.isArray(data) ? data : [];
          const moves = snapshots
            .map((snapshot) => {
              const item = snapshot as Record<string, unknown>;
              return item?.taskUid && item.start_at
                ? {
                    task_uid: item.taskUid as string,
                    start_at: item.start_at as string,
                  }
                : null;
            })
            .filter(
              (
                move
              ): move is { task_uid: string; start_at: string } => Boolean(move)
            );
          if (moves.length > 0) {
            bulkMoveTasksMutation.mutate(moves);
          }
          break;
        }

        case "link-create": {
          break;
        }

        case "dep-delete": {
          if (direction === "undo" && entry.before) {
            const dep = entry.before as Dependency;
            createDepMutation.mutate({
              predecessor_task_uid: dep.predecessor_task_uid,
              successor_task_uid: dep.successor_task_uid,
              link_type: dep.link_type,
              lag_value: dep.lag_value,
              lag_unit: dep.lag_unit,
            });
          }
          break;
        }

        case "dep-update": {
          const snapshot = data as Record<string, unknown>;
          if (snapshot?.depId) {
            const patch: Record<string, unknown> = {};
            if ("link_type" in snapshot) patch.link_type = snapshot.link_type;
            if ("lag_value" in snapshot) patch.lag_value = snapshot.lag_value;
            if ("lag_unit" in snapshot) patch.lag_unit = snapshot.lag_unit;
            updateDepMutation.mutate({
              depId: snapshot.depId as string,
              patch: patch as any,
            });
          }
          break;
        }
      }
    },
    [bulkMoveTasksMutation, updateTaskMutation, createDepMutation, updateDepMutation]
  );

  // ── Undo / Redo (Ctrl-Z / Ctrl-Y) ─────────────────────────
  useEffect(() => {
    const handleUndoRedo = (e: KeyboardEvent) => {
      if (editing) return;
      if (e.key === "Escape" && selectedTaskUids.length > 0) {
        clearSelectedTasks();
        return;
      }
      const isCtrlZ = (e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey;
      const isCtrlY =
        (e.ctrlKey || e.metaKey) &&
        (e.key === "y" || (e.key === "z" && e.shiftKey));

      if (isCtrlZ) {
        e.preventDefault();
        const entry = undo();
        if (entry) applyUndoEntry(entry, "undo");
        return;
      }
      if (isCtrlY) {
        e.preventDefault();
        const entry = redo();
        if (entry) applyUndoEntry(entry, "redo");
      }
    };

    window.addEventListener("keydown", handleUndoRedo);
    return () => window.removeEventListener("keydown", handleUndoRedo);
  }, [
    applyUndoEntry,
    clearSelectedTasks,
    editing,
    redo,
    selectedTaskUids.length,
    undo,
  ]);

  // ── Keyboard navigation ────────────────────────────────────
  const handleIndentOutdent = useCallback(
    (taskUid: string, indent: boolean) => {
      const task = taskMap.get(taskUid);
      if (!task) return;
      if (indent) {
        const siblings = [...tasks]
          .filter((t) => t.parent_id === task.parent_id && !t.archived_at)
          .sort((a, b) => a.sort_order - b.sort_order);
        const idx = siblings.findIndex((t) => t.task_uid === taskUid);
        if (idx <= 0) return;
        updateTaskMutation.mutate({
          taskUid,
          patch: { parent_id: siblings[idx - 1].task_uid },
        });
      } else {
        if (!task.parent_id) return;
        const parent = taskMap.get(task.parent_id);
        if (!parent) return;
        updateTaskMutation.mutate({
          taskUid,
          patch: { parent_id: parent.parent_id ?? null },
        });
      }
    },
    [taskMap, tasks, updateTaskMutation]
  );

  const handleAddTask = useCallback(() => {
    const insertAfter = selectedTaskUid ?? undefined;
    const selectedTask = selectedTaskUid ? taskMap.get(selectedTaskUid) : null;
    createTaskMutation.mutate(
      {
        name: "New Task",
        parent_id: selectedTask?.parent_id ?? null,
        insert_after: insertAfter,
      } as any,
      {
        onSuccess: (data) => {
          if (data.task) {
            selectTaskNow(data.task.task_uid);
          }
        },
      }
    );
  }, [createTaskMutation, selectTaskNow, selectedTaskUid, taskMap]);

  const requestDeleteTasks = useCallback(
    (taskUids: string[]) => {
      if (taskUids.length === 0) return;
      const uniqueTaskUids = Array.from(new Set(taskUids));
      const names = uniqueTaskUids
        .map((uid) => taskMap.get(uid)?.name)
        .filter((value): value is string => Boolean(value));
      setConfirmDialog({
        kind: "tasks",
        taskUids: uniqueTaskUids,
        title:
          uniqueTaskUids.length === 1
            ? `Delete "${names[0] ?? "task"}"?`
            : `Delete ${uniqueTaskUids.length} selected tasks?`,
        description:
          uniqueTaskUids.length === 1
            ? "This also removes any child tasks and related dependency links."
            : "This removes all selected tasks, any child tasks beneath them, and related dependency links.",
      });
    },
    [taskMap]
  );

  const handleDeleteSelectedTask = useCallback(() => {
    const taskUids =
      selectedTaskUids.length > 0
        ? selectedTaskUids
        : selectedTaskUid
        ? [selectedTaskUid]
        : [];
    requestDeleteTasks(taskUids);
  }, [requestDeleteTasks, selectedTaskUid, selectedTaskUids]);

  const confirmDeletion = useCallback(() => {
    if (!confirmDialog) return;

    if (confirmDialog.kind === "tasks") {
      const taskUids = confirmDialog.taskUids;
      const mutation =
        taskUids.length === 1
          ? deleteTaskMutation.mutate(taskUids[0], {
              onSuccess: () => clearSelectedTasks(),
            })
          : deleteTasksMutation.mutate(taskUids, {
              onSuccess: () => clearSelectedTasks(),
            });
      setConfirmDialog(null);
      return mutation;
    }

    if (confirmDialog.savedViewId) {
      deleteSavedViewMutation.mutate(confirmDialog.savedViewId, {
        onSuccess: () => {
          setActiveViewId("builtin:primary");
        },
      });
    } else if (confirmDialog.builtInViewId && schedule) {
      const nextHidden = Array.from(
        new Set([...hiddenBuiltInViewIds, confirmDialog.builtInViewId])
      );
      updateScheduleMutation.mutate({
        view_state: {
          ...(schedule.view_state ?? {}),
          hidden_builtin_views: nextHidden,
        },
      });
      setActiveViewId("builtin:primary");
      toast.success("Built-in view removed from this schedule");
    }

    setConfirmDialog(null);
  }, [
    clearSelectedTasks,
    confirmDialog,
    deleteSavedViewMutation,
    deleteTaskMutation,
    deleteTasksMutation,
    hiddenBuiltInViewIds,
    schedule,
    updateScheduleMutation,
  ]);

  const closeSidePanels = useCallback(() => {
    setActiveSidePanel(null);
  }, []);

  const openSidePanel = useCallback(
    (panel: Exclude<SidePanelTab, null>) => {
      if (panel !== "calendars" && !selectedTaskUid) {
        toast.info("Select a task first to open that panel.");
        return;
      }
      setActiveSidePanel((current) => (current === panel ? null : panel));
    },
    [selectedTaskUid]
  );

  const handleUndoClick = useCallback(() => {
    const entry = undo();
    if (entry) applyUndoEntry(entry, "undo");
  }, [applyUndoEntry, undo]);

  const handleRedoClick = useCallback(() => {
    const entry = redo();
    if (entry) applyUndoEntry(entry, "redo");
  }, [applyUndoEntry, redo]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (editing) return;
      const target = e.target as HTMLElement | null;
      if (target?.dataset?.editing === "true") return;
      if (
        target?.closest("input, textarea, select, button, [contenteditable='true']")
      ) {
        return;
      }

      const activeTaskUid = selectedTaskUidRef.current;
      const activeField = focusedFieldRef.current;
      const selectedIdx = activeTaskUid
        ? rowIndexMap.get(activeTaskUid) ?? -1
        : -1;

      // Excel-style cell navigation:
      //   Tab          → next column (Shift+Tab → previous column)
      //   Alt+Right/Left → same as Tab/Shift+Tab (mouse-free alternate)
      //   F2           → edit the focused cell
      //   Enter        → edit the focused cell (then move down on commit)
      // Indent/Outdent moved to Alt+Shift+Right / Alt+Shift+Left so the
      // primary Tab key matches Excel/Sheets behaviour the user asked for.
      if (e.key === "Tab" && activeTaskUid) {
        e.preventDefault();
        if (e.altKey && e.shiftKey) {
          handleIndentOutdent(activeTaskUid, !e.shiftKey);
          return;
        }
        moveFocusedField(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === "F2" && activeTaskUid) {
        e.preventDefault();
        const col = visibleColumns.find((c) => c.field === activeField);
        if (col?.editable) {
          setEditing({ taskUid: activeTaskUid, field: activeField });
        }
        return;
      }
      if (
        e.key === "Delete" &&
        (selectedTaskUids.length > 0 || activeTaskUid) &&
        (e.metaKey || e.ctrlKey)
      ) {
        e.preventDefault();
        handleDeleteSelectedTask();
        return;
      }
      // ── Row navigation (MS-Project-style) ─────────────────────
      // Up/Down move the selected row, Home/End jump to ends,
      // PageUp/PageDown move ten rows at a time, Left/Right move
      // across columns Excel-style, and Space toggles expand/collapse
      // on a summary.
      //
      // PERFORMANCE: holding an arrow key fires keydowns at ~30 Hz.
      // Calling setKeyboardTaskUid() per keydown caused the grid to
      // freeze because the workspace re-render is expensive (it runs
      // the whole virtualizer + scroll cascade). We bypass React for
      // the visual highlight: we synchronously update DOM classes on
      // the row elements via `data-task-uid`, so the teal selection
      // border tracks the key hold at native speed. The actual React
      // state commit (`setKeyboardTaskUid` / global `selectTask`) only
      // fires after the user pauses for 90ms, via the existing
      // `syncKeyboardSelection` debounce.
      // Used for one-shot jumps (Home / End / PageUp / PageDown). For
      // continuous holds (ArrowUp / ArrowDown) we use `enqueueRowMove`
      // which paces movement at one cell per frame and hides the cell
      // ring during the drain.
      const moveTo = (idx: number) => {
        const clamped = Math.max(0, Math.min(flatRows.length - 1, idx));
        const target = flatRows[clamped];
        if (!target) return;
        const nextUid = target.task.task_uid;
        selectedTaskUidRef.current = nextUid;

        // Cancel any in-flight nav queue so a Home/End jump beats a
        // pending arrow-key drain.
        navQueueRef.current = 0;
        if (navQueueFrameRef.current !== null) {
          window.cancelAnimationFrame(navQueueFrameRef.current);
          navQueueFrameRef.current = null;
        }
        isNavigatingRef.current = false;
        if (idleFocusTimerRef.current) {
          window.clearTimeout(idleFocusTimerRef.current);
          idleFocusTimerRef.current = null;
        }

        paintKeyboardFocus(nextUid, focusedFieldRef.current, /*paintCellRing*/ true);
        revealGridField(focusedFieldRef.current);
        const scrolled = revealGridRow(clamped);
        if (scrolled) {
          scheduleKeyboardPaint(nextUid, focusedFieldRef.current);
        }
        syncKeyboardSelection(nextUid);
      };

      if (e.key === "ArrowDown" && flatRows.length > 0) {
        e.preventDefault();
        // Frame-paced queue: visits every cell at screen refresh rate
        // and hides the cell ring during the drain (it comes back when
        // the user pauses). Avoids both the freeze AND the visual
        // strobing the user reported.
        enqueueRowMove(+1);
      } else if (e.key === "ArrowUp" && flatRows.length > 0) {
        e.preventDefault();
        enqueueRowMove(-1);
      } else if (e.key === "Home" && flatRows.length > 0) {
        e.preventDefault();
        moveTo(0);
      } else if (e.key === "End" && flatRows.length > 0) {
        e.preventDefault();
        moveTo(flatRows.length - 1);
      } else if (e.key === "PageDown" && flatRows.length > 0) {
        e.preventDefault();
        moveTo((selectedIdx < 0 ? 0 : selectedIdx) + 10);
      } else if (e.key === "PageUp" && flatRows.length > 0) {
        e.preventDefault();
        moveTo((selectedIdx < 0 ? 0 : selectedIdx) - 10);
      } else if (e.key === "ArrowRight" && activeTaskUid && e.altKey && e.shiftKey) {
        // Alt+Right → next column (Excel-style alternate to Tab).
        e.preventDefault();
        handleIndentOutdent(activeTaskUid, true);
      } else if (e.key === "ArrowLeft" && activeTaskUid && e.altKey && e.shiftKey) {
        // Alt+Left → previous column (Excel-style alternate to Shift+Tab).
        e.preventDefault();
        handleIndentOutdent(activeTaskUid, false);
      } else if (e.key === "ArrowRight" && activeTaskUid) {
        e.preventDefault();
        moveFocusedField(1);
      } else if (e.key === "ArrowLeft" && activeTaskUid) {
        e.preventDefault();
        moveFocusedField(-1);
      } else if (
        e.key === " " &&
        activeTaskUid &&
        flatRows[selectedIdx]?.hasChildren
      ) {
        e.preventDefault();
        toggleExpand(activeTaskUid);
      } else if (e.key === "Enter" && activeTaskUid) {
        // Excel-style: Enter edits the currently focused field. If the
        // focused column isn't editable (e.g. a computed field), fall
        // back to editing the name. The CellEditor commits on Enter and
        // the existing handler moves selection down.
        e.preventDefault();
        const field = focusedFieldRef.current;
        const col = visibleColumns.find((c) => c.field === field);
        const fieldToEdit: ColumnField =
          col?.editable ? field : "name";
        focusedFieldRef.current = fieldToEdit;
        setFocusedField(fieldToEdit);
        setEditing({ taskUid: activeTaskUid, field: fieldToEdit });
      } else if (e.key === "Escape") {
        selectTaskNow(null);
        closeSidePanels();
      } else if (
        // ── Excel-style type-to-edit ────────────────────────────────
        // Any single printable key (a-z, 0-9, punctuation, etc.) without
        // a modifier opens the editor on the focused cell, seeded with
        // that character. Skips boolean cells and read-only columns so
        // a stray 'y' doesn't flip flags unexpectedly.
        activeTaskUid &&
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const field = focusedFieldRef.current;
        const col = visibleColumns.find((c) => c.field === field);
        if (col?.editable && col.editor && col.editor !== "boolean") {
          e.preventDefault();
          setEditing({
            taskUid: activeTaskUid,
            field,
            seedKey: e.key,
          });
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    closeSidePanels,
    flatRows,
    selectedTaskUids.length,
    editing,
    rowIndexMap,
    handleDeleteSelectedTask,
    handleIndentOutdent,
    toggleExpand,
    moveFocusedField,
    paintKeyboardFocus,
    revealGridField,
    revealGridRow,
    scheduleKeyboardPaint,
    syncKeyboardSelection,
    selectTaskNow,
    visibleColumns,
  ]);

  // ── Dep panel data ─────────────────────────────────────────
  const selectedTask = selectedTaskUid
    ? taskMap.get(selectedTaskUid)
    : undefined;
  const detailsPanelOpen =
    activeSidePanel === "details" || activeSidePanel === "progress";
  const calendarPanelOpen = activeSidePanel === "calendars";
  const depPanelOpen = activeSidePanel === "links";
  /** All panels (Task Details, Calendar, Dependency) render as a bottom
      sheet anchored under the Gantt chart (not the table). */
  const bottomSheetMode = detailsPanelOpen || calendarPanelOpen || depPanelOpen;
  const bottomSheetHeight = calendarPanelOpen ? 460 : 340;
  /** Pixel offset from the workspace left edge where the Gantt pane begins.
      The bottom sheet and its backdrop are offset by this so they do NOT
      overlap the task-name table column. */
  const ganttStartX =
    (splitPx ?? Math.round(workspaceWidth * (workspaceWidth < 1100 ? 0.5 : 0.38))) + 4; // +4px divider
  const selectedPreds = selectedTaskUid
    ? predecessorMap.get(selectedTaskUid) ?? []
    : [];
  const selectedSuccs = selectedTaskUid
    ? successorMap.get(selectedTaskUid) ?? []
    : [];
  const filterOptions = useMemo(
    () => ({
      area: uniqueOptions(tasks, taskMap, "area"),
      trade: uniqueOptions(tasks, taskMap, "trade"),
      zone: uniqueOptions(tasks, taskMap, "zone"),
      building: uniqueOptions(tasks, taskMap, "building"),
      level_floor: uniqueOptions(tasks, taskMap, "level_floor"),
      responsible_company: uniqueOptions(tasks, taskMap, "responsible_company"),
    }),
    [taskMap, tasks]
  );
  const activeManualFilterCount = useMemo(() => {
    return Object.entries(filters).filter(
      ([, value]) => value !== "" && value !== false
    ).length;
  }, [filters]);
  const activeFlagFilterCount =
    Number(filters.critical) +
    Number(filters.milestone) +
    Number(filters.longLead) +
    Number(filters.permitInspection);
  const hasFilteringState =
    activeManualFilterCount > 0 ||
    activeViewFilters.length > 0 ||
    showCriticalOnly ||
    searchQuery.trim().length > 0;
  const emptyStateTitle =
    tasks.length === 0
      ? "Start building your schedule"
      : showCriticalOnly
      ? "No critical tasks visible"
      : hasFilteringState
      ? "No tasks match the current view"
      : "No tasks yet";
  const emptyStateDescription =
    tasks.length === 0
      ? "Add your first task to start building logic, hierarchy, and timeline structure."
      : showCriticalOnly
      ? "Turn off Critical Only to bring the full schedule back into view."
      : hasFilteringState
      ? "Adjust the active view, search, or filters to bring tasks back into the workspace."
      : "Add a task to start building your schedule.";

  const closeRowMenu = useCallback(() => setRowMenu(null), []);

  const insertTaskNear = useCallback(
    (task: Task, position: "above" | "below") => {
      const sorted = [...tasks]
        .filter((t) => !t.archived_at)
        .sort((a, b) => a.sort_order - b.sort_order);
      const idx = sorted.findIndex((t) => t.task_uid === task.task_uid);
      const insertAfter =
        position === "below"
          ? task.task_uid
          : idx > 0
          ? sorted[idx - 1].task_uid
          : undefined;
      createTaskMutation.mutate({
        name: "New Task",
        parent_id: task.parent_id,
        insert_after: insertAfter,
      } as any);
      closeRowMenu();
    },
    [tasks, createTaskMutation, closeRowMenu]
  );

  const makeMilestonePatch = useCallback(
    (task: Task, nextMilestone: boolean): Partial<TaskUpdate> => {
      if (nextMilestone) {
        return { is_milestone: true, duration_minutes: 0 };
      }
      const oneWorkday = Math.max(60, Math.round(effectiveHoursPerDay * 60));
      return {
        is_milestone: false,
        ...(task.duration_minutes <= 0 ? { duration_minutes: oneWorkday } : {}),
      };
    },
    [effectiveHoursPerDay]
  );

  const toggleTaskMilestone = useCallback(
    (task: Task) => {
      updateTaskMutation.mutate({
        taskUid: task.task_uid,
        patch: makeMilestonePatch(task, !task.is_milestone),
      });
      closeRowMenu();
    },
    [makeMilestonePatch, updateTaskMutation, closeRowMenu]
  );

  const toggleTaskInspection = useCallback(
    (task: Task) => {
      updateTaskMutation.mutate({
        taskUid: task.task_uid,
        patch: { is_permit_inspection: !task.is_permit_inspection },
      });
      closeRowMenu();
    },
    [updateTaskMutation, closeRowMenu]
  );

  // ── Bulk actions (operate on `selectedTaskUids`) ─────────────
  // The multi-select toolbar previously only exposed Delete. The grid's
  // checkbox column was effectively decorative for any other action.
  // These helpers fire one mutation per task — the queries already
  // collapse cache writes — and surface a single toast summarising the
  // batch so the user gets confirmation that the bulk action ran.
  const bulkSetFlag = useCallback(
    (
      uids: string[],
      patch: Partial<TaskUpdate>,
      verb: string
    ) => {
      if (uids.length === 0) return;
      for (const uid of uids) {
        updateTaskMutation.mutate({ taskUid: uid, patch });
      }
      toast.success(
        `${verb} applied to ${uids.length} task${uids.length === 1 ? "" : "s"}`
      );
    },
    [updateTaskMutation]
  );

  const bulkSetMilestone = useCallback(
    (uids: string[], nextMilestone: boolean) => {
      if (uids.length === 0) return;
      let touched = 0;
      for (const uid of uids) {
        const task = taskMap.get(uid);
        if (!task) continue;
        updateTaskMutation.mutate({
          taskUid: uid,
          patch: makeMilestonePatch(task, nextMilestone),
        });
        touched++;
      }
      if (touched > 0) {
        toast.success(
          `${nextMilestone ? "Set as milestone" : "Cleared milestone"} on ${touched} task${touched === 1 ? "" : "s"}`
        );
      }
    },
    [makeMilestonePatch, taskMap, updateTaskMutation]
  );

  const bulkIndent = useCallback(
    async (uids: string[]) => {
      if (uids.length === 0) return;
      const selectedSet = new Set(uids);
      // Plan every reparenting BEFORE we issue any network calls. Using
      // the closure-captured `tasks` snapshot guarantees that each task's
      // target parent is computed against the pre-mutation siblings — we
      // walk back over selected siblings so consecutive selections all
      // flatten under the same eligible (unselected) anchor.
      const ordered = uids
        .map((uid) => taskMap.get(uid))
        .filter((t): t is Task => Boolean(t))
        .sort((a, b) => a.sort_order - b.sort_order);

      const plan: Array<{ taskUid: string; newParentId: string }> = [];
      for (const t of ordered) {
        const siblings = tasks
          .filter((s) => s.parent_id === t.parent_id && !s.archived_at)
          .sort((a, b) => a.sort_order - b.sort_order);
        const idx = siblings.findIndex((s) => s.task_uid === t.task_uid);
        let parentIdx = idx - 1;
        while (parentIdx >= 0 && selectedSet.has(siblings[parentIdx].task_uid)) {
          parentIdx--;
        }
        if (parentIdx < 0) continue; // no eligible previous sibling
        plan.push({
          taskUid: t.task_uid,
          newParentId: siblings[parentIdx].task_uid,
        });
      }

      // BUG FIX: issue updates SEQUENTIALLY via mutateAsync. The previous
      // implementation fired N parallel mutations; each onSuccess
      // overwrote the entire tasks list with whatever the server saw at
      // that moment, so out-of-order responses could clobber earlier
      // reparenting and only a subset of the selection would end up
      // indented. Awaiting each call serialises them so the server
      // applies a deterministic order and each subsequent response
      // already includes the prior step's change.
      for (const op of plan) {
        try {
          await updateTaskMutation.mutateAsync({
            taskUid: op.taskUid,
            patch: { parent_id: op.newParentId },
          });
        } catch {
          // The mutation hook already surfaces a toast on error. Continue
          // applying the remaining operations rather than aborting the
          // whole batch — the user can re-select what didn't move.
        }
      }
    },
    [taskMap, tasks, updateTaskMutation]
  );

  const bulkOutdent = useCallback(
    async (uids: string[]) => {
      if (uids.length === 0) return;
      // BUG FIX: same serialisation issue as bulkIndent — parallel calls
      // raced on the response-side overwrite. Plan first, then issue
      // mutations sequentially so each response reflects the cumulative
      // state. Order deepest-first so a child outdent doesn't lose its
      // grandparent if the parent is also being outdented in the same
      // batch.
      const ordered = uids
        .map((uid) => taskMap.get(uid))
        .filter((t): t is Task => Boolean(t))
        .sort((a, b) => b.outline_level - a.outline_level);

      const plan: Array<{ taskUid: string; newParentId: string | null }> = [];
      for (const t of ordered) {
        if (!t.parent_id) continue;
        const parent = taskMap.get(t.parent_id);
        if (!parent) continue;
        plan.push({
          taskUid: t.task_uid,
          newParentId: parent.parent_id ?? null,
        });
      }

      for (const op of plan) {
        try {
          await updateTaskMutation.mutateAsync({
            taskUid: op.taskUid,
            patch: { parent_id: op.newParentId },
          });
        } catch {
          // Continue applying remaining operations on failure.
        }
      }
    },
    [taskMap, updateTaskMutation]
  );

  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const bulkMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bulkMenuOpen) return;
    function handleAway(e: MouseEvent) {
      if (!bulkMenuRef.current?.contains(e.target as Node)) {
        setBulkMenuOpen(false);
      }
    }
    window.addEventListener("mousedown", handleAway);
    return () => window.removeEventListener("mousedown", handleAway);
  }, [bulkMenuOpen]);

  /** Collect all descendant task_uids of a given parent. */
  const getDescendantUids = useCallback(
    (parentUid: string): string[] => {
      const result: string[] = [];
      const stack = [parentUid];
      while (stack.length) {
        const uid = stack.pop()!;
        for (const t of tasks) {
          if (t.parent_id === uid) {
            result.push(t.task_uid);
            stack.push(t.task_uid);
          }
        }
      }
      return result;
    },
    [tasks]
  );

  const commitSaveView = useCallback(
    (taskUids: string[] | null) => {
      const name = customViewName.trim();
      createSavedViewMutation.mutate({
        name,
        columns: visibleColumns.map((column) => ({
          field: column.field,
          width: columnWidths[column.field] ?? column.width,
          visible: true,
        })),
        filters: [...activeViewFilters, ...manualFiltersToViewFilters(filters)],
        sort_by: sortState,
        group_by: activeGroupBy,
        timescale,
        task_uids: taskUids,
      });
      setCustomViewName("");
      setSaveViewOpen(false);
      setSaveViewMode("all");
    },
    [
      customViewName,
      createSavedViewMutation,
      visibleColumns,
      columnWidths,
      activeViewFilters,
      filters,
      sortState,
      activeGroupBy,
      timescale,
    ]
  );

  const saveCurrentView = useCallback(() => {
    const name = customViewName.trim();
    if (!name) {
      toast.warning("Name the view before saving");
      return;
    }

    if (saveViewMode === "selected") {
      // Use checked tasks from the checkbox column
      if (checkedTaskUids.length === 0) {
        toast.warning("Select tasks using checkboxes first");
        return;
      }

      // Check if any selected task is a parent (has children)
      const parentUids = checkedTaskUids.filter((uid) => {
        return tasks.some((t) => t.parent_id === uid);
      });

      if (parentUids.length > 0) {
        // Show the parent-child dialog
        setParentChildPrompt({
          parentUids,
          allSelected: [...checkedTaskUids],
          onResult: (finalUids) => {
            commitSaveView(finalUids);
            setParentChildPrompt(null);
          },
        });
        return;
      }

      // No parents — save directly with selected UIDs
      commitSaveView([...checkedTaskUids]);
      return;
    }

    // "all" mode — standard filter-based view, no task_uids
    commitSaveView(null);
  }, [
    customViewName,
    saveViewMode,
    checkedTaskUids,
    tasks,
    commitSaveView,
  ]);

  const handleTaskDetailsUpdate = useCallback(
    (taskUid: string, patch: TaskUpdate) => {
      updateTaskMutation.mutate({ taskUid, patch });
    },
    [updateTaskMutation]
  );

  const handleSetScheduleDefaultCalendar = useCallback(
    (calendarId: string) => {
      updateScheduleMutation.mutate({ default_calendar_id: calendarId });
    },
    [updateScheduleMutation]
  );
  const handleCalendarSaved = useCallback(() => {
    void calendarsQuery.refetch();
  }, [calendarsQuery]);

  const virtualItems = virtualizer.getVirtualItems();
  const totalVirtualHeight = virtualizer.getTotalSize();
  const ganttCanvasWidth = Math.max(dateRange.totalWidth, ganttViewportWidth);
  const selectedMilestoneActive =
    selectedTaskUids.length > 0 &&
    selectedTaskUids.every((uid) => Boolean(taskMap.get(uid)?.is_milestone));
  const sidePanelContent = calendarPanelOpen ? (
    <CalendarManagerPanel
      projectId={projectId}
      calendars={calendars}
      scheduleDefaultCalendarId={schedule?.default_calendar_id}
      onSetScheduleDefault={handleSetScheduleDefaultCalendar}
      onCalendarSaved={handleCalendarSaved}
      onClose={closeSidePanels}
    />
  ) : detailsPanelOpen && selectedTask ? (
    <TaskDetailsPanel
      task={selectedTask}
      calendars={calendars}
      hoursPerDay={effectiveHoursPerDay}
      onUpdateTask={handleTaskDetailsUpdate}
      predecessors={selectedPreds}
      taskMap={taskMap}
      initialSection={activeSidePanel === "progress" ? "progress" : "details"}
      onClose={closeSidePanels}
    />
  ) : depPanelOpen && selectedTask ? (
    <DependencyEditorPanel
      task={selectedTask}
      taskMap={taskMap}
      predecessors={selectedPreds}
      successors={selectedSuccs}
      onUpdateDep={handlePanelUpdateDep}
      onDeleteDep={handlePanelDeleteDep}
      onClose={closeSidePanels}
    />
  ) : null;

  // ── Render ─────────────────────────────────────────────────
  return (
    <div
      ref={containerRef}
      className="scheduler-workspace relative flex min-h-0 flex-1 flex-col"
    >
      <div className="scheduler-toolbar">
        <div className="scheduler-toolbar-row scheduler-toolbar-row-primary">
          <div className="scheduler-toolbar-zone">
            <div className="scheduler-toolbar-cluster">
              <button
                type="button"
                onClick={handleAddTask}
                className="scheduler-toolbar-btn scheduler-toolbar-btn-primary"
                title="Add a new task"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Task</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedTaskUids.length > 1) {
                    bulkIndent(selectedTaskUids);
                  } else if (selectedTaskUid) {
                    handleIndentOutdent(selectedTaskUid, true);
                  }
                }}
                disabled={!selectedTaskUid && selectedTaskUids.length === 0}
                className="scheduler-toolbar-btn"
                title={
                  selectedTaskUids.length > 1
                    ? `Indent ${selectedTaskUids.length} selected tasks`
                    : "Indent selected task"
                }
              >
                <IndentIncrease className="h-3.5 w-3.5" />
                <span>
                  {selectedTaskUids.length > 1
                    ? `Indent (${selectedTaskUids.length})`
                    : "Indent"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedTaskUids.length > 1) {
                    bulkOutdent(selectedTaskUids);
                  } else if (selectedTaskUid) {
                    handleIndentOutdent(selectedTaskUid, false);
                  }
                }}
                disabled={!selectedTaskUid && selectedTaskUids.length === 0}
                className="scheduler-toolbar-btn"
                title={
                  selectedTaskUids.length > 1
                    ? `Outdent ${selectedTaskUids.length} selected tasks`
                    : "Outdent selected task"
                }
              >
                <IndentDecrease className="h-3.5 w-3.5" />
                <span>
                  {selectedTaskUids.length > 1
                    ? `Outdent (${selectedTaskUids.length})`
                    : "Outdent"}
                </span>
              </button>
              <TaskDocumentsButton
                projectId={projectId}
                taskUid={selectedTaskUid}
                taskName={
                  selectedTaskUid
                    ? taskMap.get(selectedTaskUid)?.name
                    : undefined
                }
              />
              {/* Bulk-actions dropdown — only shown when 2+ tasks are
                  multi-selected. Mirrors the per-row context menu so
                  users can apply Set Milestone / Set Inspection without
                  right-clicking each row individually. */}
              {selectedTaskUids.length > 1 && (
                <div ref={bulkMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setBulkMenuOpen((v) => !v)}
                    className={`scheduler-toolbar-btn ${
                      bulkMenuOpen ? "scheduler-btn-active" : ""
                    }`}
                    title={`Bulk actions for ${selectedTaskUids.length} tasks`}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                    <span>Bulk ({selectedTaskUids.length})</span>
                  </button>
                  {bulkMenuOpen && (
                    <div className="scheduler-popover absolute z-[9999] mt-1 w-[220px]">
                      <div className="px-3 py-2 text-[10px] font-bold uppercase scheduler-subtle border-b border-[var(--sched-border)]">
                        {selectedTaskUids.length} tasks
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          bulkSetMilestone(
                            selectedTaskUids,
                            !selectedMilestoneActive
                          );
                          setBulkMenuOpen(false);
                        }}
                        className="scheduler-menu-item"
                      >
                        {selectedMilestoneActive
                          ? "Clear Milestone"
                          : "Set as Milestone"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          bulkSetFlag(
                            selectedTaskUids,
                            { is_permit_inspection: true },
                            "Set as Inspection"
                          );
                          setBulkMenuOpen(false);
                        }}
                        className="scheduler-menu-item"
                      >
                        🔍 Set as Inspection
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          bulkSetFlag(
                            selectedTaskUids,
                            { is_permit_inspection: false },
                            "Cleared inspection flag"
                          );
                          setBulkMenuOpen(false);
                        }}
                        className="scheduler-menu-item"
                      >
                        Clear Inspection
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          bulkSetFlag(
                            selectedTaskUids,
                            { is_long_lead: true },
                            "Marked Long Lead"
                          );
                          setBulkMenuOpen(false);
                        }}
                        className="scheduler-menu-item"
                      >
                        ⏱ Mark Long-Lead
                      </button>
                      <div className="my-1 mx-2 h-px bg-[var(--sched-border)]" />
                      <button
                        type="button"
                        onClick={() => {
                          bulkSetFlag(
                            selectedTaskUids,
                            {
                              is_milestone: false,
                              is_permit_inspection: false,
                              is_long_lead: false,
                            },
                            "Cleared flags"
                          );
                          setBulkMenuOpen(false);
                        }}
                        className="scheduler-menu-item"
                      >
                        Clear flags
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearSelectedTasks();
                          setBulkMenuOpen(false);
                        }}
                        className="scheduler-menu-item"
                      >
                        Deselect all
                      </button>
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={handleDeleteSelectedTask}
                disabled={selectedTaskUids.length === 0 && !selectedTaskUid}
                className="scheduler-toolbar-btn scheduler-toolbar-btn-danger"
                title="Delete selected task"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {selectedTaskUids.length > 1
                    ? `Delete (${selectedTaskUids.length})`
                    : "Delete"}
                </span>
              </button>
            </div>

            <div className="scheduler-separator" />

            <button
              type="button"
              onClick={handleUndoClick}
              disabled={undoCount === 0}
              className="scheduler-icon-btn"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedoClick}
              disabled={redoCount === 0}
              className="scheduler-icon-btn"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>

            <div className="scheduler-separator" />

            <button
              type="button"
              onClick={() => reorderByDateMutation.mutate()}
              disabled={reorderByDateMutation.isPending || tasks.length === 0}
              className="scheduler-icon-btn"
              title="Sort tasks by start date"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="scheduler-toolbar-zone scheduler-toolbar-zone-center">
            <div className="scheduler-segment-control">
              {(["day", "week", "month", "quarter"] as TimescaleLevel[]).map(
                (level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setTimescale(level)}
                    className={`scheduler-segment-btn ${
                      timescale === level ? "seg-active" : ""
                    }`}
                    title={`${level.charAt(0).toUpperCase() + level.slice(1)} view`}
                  >
                    {level.charAt(0).toUpperCase() + level.slice(1)}
                  </button>
                )
              )}
            </div>

            <div className="scheduler-separator" />

            <button
              type="button"
              onClick={toggleCriticalPath}
              className={`scheduler-toolbar-btn scheduler-toolbar-btn-compact ${
                showCriticalPath ? "scheduler-btn-critical" : ""
              }`}
              title="Toggle critical path highlighting"
            >
              Critical Path
            </button>
            <button
              type="button"
              onClick={toggleCriticalOnly}
              className={`scheduler-toolbar-btn scheduler-toolbar-btn-compact ${
                showCriticalOnly ? "scheduler-btn-active" : ""
              }`}
              title="Show only critical tasks and their summary parents"
            >
              CP Only
            </button>
            <label
              className="scheduler-toolbar-field"
              title="Critical threshold in working days"
            >
              <input
                type="number"
                min={0}
                step={1}
                value={thresholdInput}
                onChange={(e) => setThresholdInput(e.target.value)}
                onBlur={commitCriticalThreshold}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  }
                }}
                className="scheduler-toolbar-number"
              />
              <span className="scheduler-subtle">d float</span>
            </label>

            <div className="scheduler-separator" />

            <button
              type="button"
              onClick={scrollToToday}
              className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
              title="Scroll Gantt to today"
            >
              Today
            </button>

            <div className="scheduler-separator" />

            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="scheduler-icon-btn"
              title="Command palette (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setShortcutPanelOpen(true)}
              className="scheduler-icon-btn"
              title="Keyboard shortcuts"
            >
              <Keyboard className="h-3.5 w-3.5" />
            </button>

            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((value) => !value)}
                className={`scheduler-icon-btn ${
                  moreMenuOpen ? "sched-icon-active" : ""
                }`}
                title="More actions"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>

              {moreMenuOpen && typeof document !== "undefined" && createPortal((() => {
                const rect = moreMenuRef.current?.getBoundingClientRect();
                const POPOVER_W = 220;
                const topPos = (rect?.bottom ?? 0) + 6;
                const rightFromEdge = window.innerWidth - (rect?.right ?? 0);
                const safeRight = Math.max(8, rightFromEdge);
                const popoverLeft = window.innerWidth - safeRight - POPOVER_W;
                const adjustedRight =
                  popoverLeft < 8
                    ? Math.max(8, window.innerWidth - 8 - POPOVER_W)
                    : safeRight;
                return (
                <div
                  ref={moreMenuPopoverRef}
                  className="scheduler-popover"
                  style={{
                    position: "fixed",
                    top: topPos,
                    right: adjustedRight,
                    width: POPOVER_W,
                    zIndex: 9999,
                    maxHeight: `calc(100vh - ${topPos + 16}px)`,
                    overflowY: "auto",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      saveBaselineMutation.mutate();
                      setMoreMenuOpen(false);
                    }}
                    disabled={
                      saveBaselineMutation.isPending || tasks.length === 0
                    }
                    className="scheduler-menu-item"
                  >
                    Save Baseline
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBaseline((value) => !value);
                      setMoreMenuOpen(false);
                    }}
                    disabled={!baselineSnapshot}
                    className="scheduler-menu-item"
                  >
                    {showBaseline ? "Hide Baseline" : "Show Baseline"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleTodayLine();
                      setMoreMenuOpen(false);
                    }}
                    className="scheduler-menu-item"
                  >
                    {showTodayLine ? "Hide Today Line" : "Show Today Line"}
                  </button>
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0" }} />
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setTemplateName("");
                      setTemplateDesc("");
                      setTemplateCategory("Custom");
                      setSaveTemplateOpen(true);
                    }}
                    disabled={tasks.length === 0}
                    className="scheduler-menu-item"
                  >
                    Save as Template
                  </button>
                </div>
                );
              })(), document.body)}
            </div>
          </div>

          <div className="scheduler-toolbar-zone justify-end">
            <ScheduleHealthBadge tasks={tasks} />
            <span
              className={`scheduler-status-indicator ${
                saveStatus === "saving"
                  ? "is-saving"
                  : saveStatus === "error"
                  ? "is-error"
                  : saveStatus === "unsaved"
                  ? "is-unsaved"
                  : "is-saved"
              }`}
              title="Save status"
            >
              {saveStatus === "saving"
                ? "Saving..."
                : saveStatus === "error"
                ? "Error"
                : saveStatus === "unsaved"
                ? "Unsaved changes"
                : "Saved ✓"}
            </span>
          </div>
        </div>

        <div className="scheduler-subtoolbar">
          <div className="scheduler-toolbar-row scheduler-toolbar-row-secondary">
            <div className="scheduler-toolbar-zone min-w-0 flex-1">
              <label className="scheduler-view-picker">
                <span className="scheduler-view-picker-label">View</span>
                <select
                  value={activeViewId}
                  onChange={(e) => setActiveViewId(e.target.value)}
                  className="scheduler-view-picker-select"
                  title="Select view"
                >
                  <optgroup label="Built-in views">
                    {visibleBuiltInViews.map((view) => (
                      <option key={view.id} value={`builtin:${view.id}`}>
                        {view.name}
                      </option>
                    ))}
                  </optgroup>
                  {savedViews.length > 0 && (
                    <optgroup label="Saved views">
                      {savedViews.map((view) => (
                        <option key={view.id} value={`saved:${view.id}`}>
                          {view.name}{view.task_uids ? " (selected)" : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <ChevronDown className="pointer-events-none h-3.5 w-3.5 scheduler-subtle" />
              </label>

              <label className="scheduler-search">
                <Search className="h-3.5 w-3.5 scheduler-subtle" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search tasks"
                  className="scheduler-search-input"
                />
              </label>

              <button
                type="button"
                onClick={() => setFiltersOpen((value) => !value)}
                className={`scheduler-toolbar-btn scheduler-toolbar-btn-compact ${
                  filtersOpen || activeManualFilterCount > 0
                    ? "scheduler-btn-active"
                    : "scheduler-input"
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                <span>
                  Filters
                  {activeManualFilterCount > 0
                    ? ` (${activeManualFilterCount})`
                    : ""}
                </span>
              </button>

              {(activeManualFilterCount > 0 || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilters(EMPTY_FILTERS);
                    setSearchQuery("");
                  }}
                  className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
                >
                  Clear
                </button>
              )}

              {activeGroupBy && (
                <span className="scheduler-chip rounded-full px-2 py-1 text-[11px] font-semibold">
                  Grouped by {activeGroupBy.replace("_", " ")}
                </span>
              )}
            </div>

            <div className="scheduler-toolbar-zone shrink-0 justify-end">
              <ImportExportControls
                projectId={projectId}
                scheduleId={scheduleId}
                visibleColumns={visibleColumns}
                visibleTaskUids={flatRows.map((row) => row.task.task_uid)}
                selectedTaskUid={selectedTaskUid}
                checkedTaskUids={checkedTaskUids}
                showCriticalPath={showCriticalPath}
                timescale={timescale}
                hoursPerDay={effectiveHoursPerDay}
              />

              <div className="scheduler-separator" />

              {saveViewOpen ? (
                <div className="flex items-center gap-2">
                  <input
                    value={customViewName}
                    onChange={(e) => setCustomViewName(e.target.value)}
                    placeholder="View name"
                    className="scheduler-input h-8 w-[140px] rounded-md px-2 text-xs"
                  />
                  {/* Mode toggle: All tasks vs Selected tasks */}
                  <select
                    value={saveViewMode}
                    onChange={(e) =>
                      setSaveViewMode(e.target.value as "all" | "selected")
                    }
                    className="scheduler-select h-8 rounded-md px-1.5 text-[11px] font-semibold"
                    title="Choose which tasks to include in this view"
                  >
                    <option value="all">All Tasks</option>
                    <option value="selected">
                      Checked ({checkedTaskUids.length})
                    </option>
                  </select>
                  <button
                    type="button"
                    onClick={saveCurrentView}
                    disabled={
                      saveViewMode === "selected" &&
                      checkedTaskUids.length === 0
                    }
                    className="scheduler-toolbar-btn scheduler-toolbar-btn-compact scheduler-btn-active"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSaveViewOpen(false);
                      setCustomViewName("");
                      setSaveViewMode("all");
                    }}
                    className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSaveViewOpen(true)}
                    className="scheduler-toolbar-btn scheduler-toolbar-btn-compact scheduler-input"
                  >
                    Save View
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeSavedView) {
                        setConfirmDialog({
                          kind: "view",
                          savedViewId: activeSavedView.id,
                          title: `Delete "${activeSavedView.name}"?`,
                          description:
                            "This custom view will be removed from the schedule.",
                        });
                        return;
                      }
                      if (
                        activeBuiltInView?.id &&
                        activeBuiltInView.id !== "primary"
                      ) {
                        setConfirmDialog({
                          kind: "view",
                          builtInViewId: activeBuiltInView.id,
                          title: `Remove "${activeBuiltInView.name}" from this schedule?`,
                          description:
                            "This hides the built-in view for this schedule only. You can restore built-in views later.",
                        });
                        return;
                      }
                      toast.info(
                        "Primary Planning stays available as the fallback view."
                      );
                    }}
                    className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
                    title="Delete the active view"
                  >
                    Delete View
                  </button>
                  {hiddenBuiltInViewIds.length > 0 && schedule ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateScheduleMutation.mutate({
                          view_state: {
                            ...(schedule.view_state ?? {}),
                            hidden_builtin_views: [],
                          },
                        })
                      }
                      className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
                      title="Restore hidden built-in views"
                    >
                      Restore Views
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {filtersOpen && (
            <div className="scheduler-filter-bar grid grid-cols-[repeat(auto-fit,minmax(126px,1fr))] gap-2 px-3 py-2">
              <FilterSelect
                label="Area"
                value={filters.area}
                options={filterOptions.area}
                onChange={(value) =>
                  setFilters((prev) => ({ ...prev, area: value }))
                }
              />
              <FilterSelect
                label="Trade"
                value={filters.trade}
                options={filterOptions.trade}
                onChange={(value) =>
                  setFilters((prev) => ({ ...prev, trade: value }))
                }
              />
              <FilterSelect
                label="Level"
                value={filters.level_floor}
                options={filterOptions.level_floor}
                onChange={(value) =>
                  setFilters((prev) => ({ ...prev, level_floor: value }))
                }
              />
              <FilterSelect
                label="Company"
                value={filters.responsible_company}
                options={filterOptions.responsible_company}
                onChange={(value) =>
                  setFilters((prev) => ({
                    ...prev,
                    responsible_company: value,
                  }))
                }
              />
              <RangeFilter
                label="%"
                min={filters.percentMin}
                max={filters.percentMax}
                onMin={(value) =>
                  setFilters((prev) => ({ ...prev, percentMin: value }))
                }
                onMax={(value) =>
                  setFilters((prev) => ({ ...prev, percentMax: value }))
                }
              />
              <RangeFilter
                label="Float"
                min={filters.floatMin}
                max={filters.floatMax}
                onMin={(value) =>
                  setFilters((prev) => ({ ...prev, floatMin: value }))
                }
                onMax={(value) =>
                  setFilters((prev) => ({ ...prev, floatMax: value }))
                }
              />
              <label className="scheduler-input flex h-8 items-center gap-1 rounded px-2 text-[11px] font-semibold">
                Date
                <input
                  type="date"
                  value={filters.dateFrom}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      dateFrom: e.target.value,
                    }))
                  }
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                />
                <span>-</span>
                <input
                  type="date"
                  value={filters.dateTo}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, dateTo: e.target.value }))
                  }
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                />
              </label>
              <div
                ref={flagsMenuRef}
                className="relative flex h-8 items-center"
              >
                <button
                  type="button"
                  onClick={() => setFlagsMenuOpen((value) => !value)}
                  className={`scheduler-toolbar-btn scheduler-toolbar-btn-compact ${
                    flagsMenuOpen || activeFlagFilterCount > 0
                      ? "scheduler-btn-active"
                      : "scheduler-input"
                  }`}
                  title="Task flags"
                >
                  <span>
                    Flags
                    {activeFlagFilterCount > 0
                      ? ` (${activeFlagFilterCount})`
                      : ""}
                  </span>
                  <ChevronDown className="h-3 w-3 opacity-70" />
                </button>

                {flagsMenuOpen && (
                  <div className="scheduler-popover absolute right-0 top-full z-30 mt-2 w-52 p-3">
                    <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--sched-text-muted)]">
                      Flag filters
                    </div>
                    <div className="flex flex-col gap-2">
                      <QuickToggle
                        active={filters.critical}
                        label="Critical"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            critical: !prev.critical,
                          }))
                        }
                      />
                      <QuickToggle
                        active={filters.milestone}
                        label="Milestone"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            milestone: !prev.milestone,
                          }))
                        }
                      />
                      <QuickToggle
                        active={filters.longLead}
                        label="Long Lead"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            longLead: !prev.longLead,
                          }))
                        }
                      />
                      <QuickToggle
                        active={filters.permitInspection}
                        label="Permit"
                        onClick={() =>
                          setFilters((prev) => ({
                            ...prev,
                            permitInspection: !prev.permitInspection,
                          }))
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Main split area ──────────────────────────────── */}
      <div className="scheduler-main relative flex flex-1 overflow-hidden">
        {/* ── LEFT PANE: Grid ─────────────────────────────── */}
        <div
          className="scheduler-grid-pane flex flex-col overflow-hidden"
          style={{
            width:
              splitPx ??
              clampGridSplit(
                Math.round(
                  workspaceWidth * (workspaceWidth < 1100 ? 0.5 : 0.38)
                )
              ),
            minWidth: gridMinWidth,
          }}
        >
          {/* Grid header — clips to pane width, scrolls with body */}
          <div ref={gridHeaderRef} className="overflow-hidden shrink-0">
            <GridHeader
              columnWidths={columnWidths}
              columns={visibleColumns}
              onResize={resizeColumn}
              sortState={sortState}
              onSort={handleSort}
              allChecked={
                flatRows.length > 0 &&
                flatRows.every((row) => checkedTaskUidSet.has(row.task.task_uid))
              }
              someChecked={flatRows.some((row) =>
                checkedTaskUidSet.has(row.task.task_uid)
              )}
              onToggleAllChecked={() => {
                const visibleTaskUids = flatRows.map((row) => row.task.task_uid);
                const allVisibleChecked =
                  visibleTaskUids.length > 0 &&
                  visibleTaskUids.every((uid) => checkedTaskUidSet.has(uid));
                if (allVisibleChecked) {
                  clearSelectedTasks();
                  return;
                }
                clearSelectedTasks();
                checkTasks(visibleTaskUids);
              }}
            />
          </div>

          {/* Grid body (vertical scroll hidden — synced from gantt) */}
          <div
            ref={gridBodyRef}
            className="flex-1 overflow-x-auto"
            style={{ overflowY: "hidden" }}
            onWheelCapture={(e) => {
              if (!ganttBodyRef.current || Math.abs(e.deltaY) < 0.5) return;
              ganttBodyRef.current.scrollTop += e.deltaY;
              e.preventDefault();
            }}
            onScroll={(e) => {
              // Sync header horizontal scroll with body
              if (gridHeaderRef.current) {
                gridHeaderRef.current.scrollLeft = (
                  e.target as HTMLDivElement
                ).scrollLeft;
              }
            }}
          >
            <div
              style={{
                height: totalVirtualHeight,
                width: totalGridWidth,
                position: "relative",
              }}
            >
              {virtualItems.map((vRow) => {
                const row = flatRows[vRow.index];
                if (!row) return null;
                return (
                  <div
                    key={row.task.task_uid}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: totalGridWidth,
                      height: vRow.size,
                      transform: `translateY(${vRow.start}px)`,
                    }}
                  >
                    <GridRow
                      task={row.task}
                      tasks={tasks}
                      dependencies={dependencies}
                      taskMap={taskMap}
                      isSelected={activeGridTaskUid === row.task.task_uid}
                      isChecked={checkedTaskUidSet.has(row.task.task_uid)}
                      hasChildren={row.hasChildren}
                      isExpanded={!collapsedTasks.has(row.task.task_uid)}
                      editingField={
                        editing?.taskUid === row.task.task_uid
                          ? editing.field
                          : null
                      }
                      editingSeedKey={
                        editing?.taskUid === row.task.task_uid
                          ? editing.seedKey ?? null
                          : null
                      }
                      // Only the SELECTED row shows a focused-cell ring;
                      // unselected rows render plain so the eye isn't
                      // distracted by per-cell highlights everywhere.
                      focusedField={
                        activeGridTaskUid === row.task.task_uid ? focusedField : null
                      }
                      columnWidths={columnWidths}
                      columns={visibleColumns}
                      baselineTaskMap={baselineTaskMap}
                      onSelect={() =>
                        selectAndRevealTask(row.task.task_uid, true)
                      }
                      onToggleCheck={() =>
                        toggleTaskSelection(row.task.task_uid)
                      }
                      onContextMenu={(x, y) =>
                        setRowMenu({ task: row.task, x, y })
                      }
                      onToggleExpand={() => toggleExpand(row.task.task_uid)}
                      onStartEdit={(field) => {
                        selectedTaskUidRef.current = row.task.task_uid;
                        focusedFieldRef.current = field;
                        setFocusedField(field);
                        setEditing({ taskUid: row.task.task_uid, field });
                      }}
                      onFocusCell={(field) => {
                        focusedFieldRef.current = field;
                        setFocusedField(field);
                      }}
                      onCommitEdit={(field, value) =>
                        commitEdit(row.task.task_uid, field, value)
                      }
                      onCancelEdit={() => setEditing(null)}
                      hoursPerDay={effectiveHoursPerDay}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── DIVIDER ─────────────────────────────────────── */}
        <div
          className="scheduler-divider group relative flex w-[4px] cursor-col-resize items-center justify-center transition-colors"
          onMouseDown={handleSplitDragStart}
          onDoubleClick={handleSplitDoubleClick}
          title="Drag to resize. Double-click to reset."
        >
          <div className="h-6 w-[2px] rounded-full bg-[var(--sched-border-strong)] transition-colors group-hover:bg-[var(--brand-teal)]" />
        </div>

        {/* ── RIGHT PANE: Gantt (hidden when a side panel is open) ── */}
        <div className="scheduler-gantt-pane flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Timescale header (syncs with horizontal scroll) */}
          <div className="overflow-hidden" style={{ height: HEADER_HEIGHT }}>
            <div
              style={{
                transform: `translateX(-${ganttScrollLeft}px)`,
                height: TIMESCALE_HEADER_HEIGHT,
              }}
            >
              <GanttTimescaleHeader
                dateRange={dateRange}
                zoom={timescale}
                scrollLeft={ganttScrollLeft}
                viewportWidth={ganttViewportWidth}
                calendar={effectiveDefaultCalendar}
              />
            </div>
          </div>

          {/* Gantt body (drives vertical scroll + has horizontal scroll) */}
          <div
            ref={ganttBodyRef}
            className="scheduler-gantt-body flex-1 overflow-auto"
            title="Gantt navigation: drag empty space to pan. Ctrl-drag, or Ctrl-right-drag over bars, box-selects many task bars. Drag a selected bar to move the group; it deselects after save. Ctrl/Alt + wheel zooms."
            aria-label="Gantt chart. Drag empty space to pan. Control-drag, or Control-right-drag over bars, box-selects many task bars. Drag a selected bar to move the group; it deselects after save. Control or Alt plus wheel zooms."
            onScroll={handleGanttScrollAll}
            onPointerDown={handleGanttPointerDown}
            onPointerMove={handleGanttPointerMove}
            onPointerUp={handleGanttPointerUp}
            onPointerCancel={handleGanttPointerCancel}
            onContextMenu={handleGanttContextMenu}
            onWheel={handleGanttWheel}
          >
            <div
              className="relative"
              style={{
                height: totalVirtualHeight,
                width: ganttCanvasWidth,
                minHeight: "100%",
              }}
            >
              {/* Non-working day shading */}
              {nonWorkingColumns.map((col, i) => (
                <div
                  key={`nw-${i}`}
                  className="absolute top-0 pointer-events-none"
                  style={{
                    left: col.x,
                    width: col.width,
                    height: totalVirtualHeight,
                    background:
                      col.reason === "holiday" || col.reason === "exception"
                        ? "repeating-linear-gradient(180deg, rgba(248,113,113,0.12) 0px, rgba(248,113,113,0.12) 32px, rgba(248,113,113,0.06) 32px, rgba(248,113,113,0.06) 64px)"
                        : "repeating-linear-gradient(180deg, var(--gantt-nonworking-a) 0px, var(--gantt-nonworking-a) 32px, var(--gantt-nonworking-b) 32px, var(--gantt-nonworking-b) 64px)",
                  }}
                />
              ))}

              {/* Row alternate striping */}
              {virtualItems.map((vRow) => {
                if (vRow.index % 2 === 0) return null;
                return (
                  <div
                    key={`stripe-${vRow.index}`}
                    className="absolute left-0 pointer-events-none"
                    style={{
                      top: vRow.start,
                      width: "100%",
                      height: vRow.size,
                      background: "rgba(148,163,184,0.035)",
                    }}
                  />
                );
              })}

              {/* Grid lines (horizontal) */}
              {virtualItems.map((vRow) => (
                <div
                  key={`hline-${vRow.index}`}
                  className="absolute left-0 pointer-events-none"
                  style={{
                    top: vRow.start + vRow.size - 1,
                    width: "100%",
                    height: 1,
                    background: "var(--sched-grid-line-soft)",
                  }}
                />
              ))}

              {ganttMarquee && (
                <div
                  className="pointer-events-none absolute z-30 rounded-sm"
                  style={{
                    left: Math.min(ganttMarquee.startX, ganttMarquee.currentX),
                    top: Math.min(ganttMarquee.startY, ganttMarquee.currentY),
                    width: Math.abs(ganttMarquee.currentX - ganttMarquee.startX),
                    height: Math.abs(ganttMarquee.currentY - ganttMarquee.startY),
                    background: "rgba(45,189,182,0.12)",
                    border: "1px solid rgba(45,189,182,0.85)",
                    boxShadow: "0 0 0 1px rgba(45,189,182,0.18)",
                  }}
                />
              )}

              {/* Today line */}
              {showTodayLine && todayX > 0 && todayX < ganttCanvasWidth && (
                <div
                  className="absolute top-0 z-20 pointer-events-none"
                  style={{
                    left: todayX - 1,
                    width: 2,
                    height: totalVirtualHeight,
                    background: "var(--color-today, #ed8936)",
                    boxShadow: "0 0 8px rgba(237,137,54,0.3)",
                  }}
                >
                  <div
                    className="absolute -left-3 top-0 rounded-b-sm px-1 py-px text-[8px] font-bold uppercase tracking-wider text-white"
                    style={{ background: "var(--color-today, #ed8936)" }}
                  >
                    Today
                  </div>
                </div>
              )}

              {/* Task bars (interactive) */}
              {virtualItems.map((vRow) => {
                const row = flatRows[vRow.index];
                if (!row) return null;
                const isTaskSelected =
                  activeGridTaskUid === row.task.task_uid ||
                  checkedTaskUidSet.has(row.task.task_uid);
                const rowDragState =
                  dragState?.taskUid === row.task.task_uid ||
                  dragState?.taskUids?.includes(row.task.task_uid)
                    ? dragState
                    : null;
                return (
                  <div
                    key={`bar-${row.task.task_uid}`}
                    // `data-gantt-task-uid` lets the keyboard-nav
                    // handler in this same file paint the row-level
                    // selection highlight via direct classList toggle —
                    // mirroring the grid's `data-task-uid` pattern. The
                    // bar wrapper paints the `is-kbd-selected` highlight
                    // through a CSS rule (see globals.css), so during a
                    // key hold the gantt highlight stays in lock-step
                    // with the grid highlight without any React render.
                    data-gantt-task-uid={row.task.task_uid}
                    className={`absolute left-0 ${
                      isTaskSelected ? "is-react-selected" : ""
                    }`}
                    style={{
                      top: vRow.start,
                      width: ganttCanvasWidth,
                      height: vRow.size,
                    }}
                  >
                    {/* Selection highlight backdrop. Always rendered so
                        the DOM-direct highlight (`is-kbd-selected` class
                        on the wrapper) can show it via CSS without a
                        React re-render. The React-driven path uses the
                        `is-react-selected` class on the wrapper for the
                        same effect. */}
                    <div
                      className="gantt-row-selection-bg absolute inset-0 pointer-events-none"
                    />
                    {isTaskSelected && (
                      <div
                        className="absolute inset-0 pointer-events-none"
                        style={{ background: "var(--sched-selected)" }}
                      />
                    )}
                    {showBaseline && baselineTaskMap.has(row.task.task_uid) && (
                      <BaselineBar
                        baselineTask={baselineTaskMap.get(row.task.task_uid)!}
                        dateRange={dateRange}
                        pxPerDay={pxPerDay}
                        hoursPerDay={effectiveHoursPerDay}
                        isMilestone={row.task.is_milestone}
                      />
                    )}
                    <InteractiveGanttRow
                      task={row.task}
                      dateRange={dateRange}
                      pxPerDay={pxPerDay}
                      isSelected={isTaskSelected}
                      isCritical={showCriticalPath && row.task.is_critical}
                      hasChildren={row.hasChildren}
                      dragState={rowDragState}
                      isConnectorDragging={isConnectorDragging}
                      calendarData={
                        row.task.calendar_id
                          ? calendarsById.get(row.task.calendar_id) ?? effectiveDefaultCalendar ?? null
                          : effectiveDefaultCalendar ?? null
                      }
                      onSelect={(event) =>
                        handleGanttTaskSelect(row.task.task_uid, event)
                      }
                      onDragStart={handleDragStart}
                      onConnectorDragStart={handleConnectorDragStart}
                      onConnectorDrop={handleConnectorDrop}
                    />
                  </div>
                );
              })}

              {/* Dependency lines + connector drag line */}
              <DependencyOverlay
                dependencies={dependencies}
                tasks={tasks}
                taskMap={taskMap}
                dateRange={dateRange}
                pxPerDay={pxPerDay}
                rowIndexMap={rowIndexMap}
                totalHeight={totalVirtualHeight}
                totalWidth={ganttCanvasWidth}
                onContextMenu={handleDepContextMenu}
                showCriticalPath={showCriticalPath}
                connectorDrag={connectorDrag}
                ganttBodyRef={ganttBodyRef}
              />
            </div>
          </div>
        </div>

        {/* Right rail removed — panel buttons moved to horizontal floating action bar */}

        {/* ── SIDE PANELS — replace Gantt area when open ────
            Task Details / Progress now render as a bottom sheet
            (see end of workspace). Calendars and Links keep the
            existing side-panel render because they need more width. */}
        {inlineSidePanel && sidePanelContent && !bottomSheetMode && (
          <>
            <div
              className="scheduler-side-panel-divider group relative flex w-[4px] cursor-col-resize items-center justify-center transition-colors"
              onMouseDown={handlePanelDragStart}
              title="Drag to resize the side panel"
            >
              <div className="h-6 w-[2px] rounded-full bg-[var(--sched-border-strong)] transition-colors group-hover:bg-[var(--brand-teal)]" />
            </div>
            <div
              className="scheduler-side-panel-shell"
              style={{ width: effectivePanelWidth }}
            >
              {sidePanelContent}
            </div>
          </>
        )}

        {overlaySidePanel && sidePanelContent && !bottomSheetMode && (
          <div
            className="scheduler-side-panel-overlay"
            style={{
              width: Math.min(
                Math.max(panelMinWidth, panelWidth),
                workspaceWidth - 52
              ),
            }}
          >
            {sidePanelContent}
          </div>
        )}

        {flatRows.length === 0 && !sidePanelContent && (
          <div
            className="absolute inset-0 z-[1] flex items-center justify-center p-6"
            aria-live="polite"
          >
            <div className="flex flex-col items-center gap-4 text-center">
              {/* Icon */}
              <div
                className="flex h-12 w-12 items-center justify-center rounded-xl"
                style={{
                  background: "rgba(45, 189, 182, 0.12)",
                  border: "1px solid rgba(45, 189, 182, 0.25)",
                }}
              >
                <CalendarDays
                  className="h-5 w-5"
                  style={{ color: "var(--sched-text-muted)" }}
                />
              </div>

              {/* Text */}
              <div>
                <p
                  className="text-sm font-semibold"
                  style={{ color: "var(--sched-text)" }}
                >
                  {emptyStateTitle}
                </p>
                <p
                  className="mt-1 max-w-[280px] text-[12px] leading-relaxed"
                  style={{ color: "var(--sched-text-muted)" }}
                >
                  {emptyStateDescription}
                </p>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {tasks.length === 0 ? (
                  <button
                    type="button"
                    onClick={handleAddTask}
                    className="scheduler-btn scheduler-btn-active flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add first task
                  </button>
                ) : (
                  <>
                    {showCriticalOnly && (
                      <button
                        type="button"
                        onClick={toggleCriticalOnly}
                        className="scheduler-btn flex h-8 items-center rounded-md px-3 text-[12px] font-medium"
                        style={{
                          border: "1px solid var(--sched-border)",
                          color: "var(--sched-text-muted)",
                        }}
                      >
                        Show all tasks
                      </button>
                    )}
                    {hasFilteringState && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilters(EMPTY_FILTERS);
                          setSearchQuery("");
                          setActiveViewId("builtin:primary");
                          if (showCriticalOnly) toggleCriticalOnly();
                        }}
                        className="scheduler-btn flex h-8 items-center rounded-md px-3 text-[12px] font-medium"
                        style={{
                          border: "1px solid var(--sched-border)",
                          color: "var(--sched-text-muted)",
                        }}
                      >
                        Reset filters
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleAddTask}
                      className="scheduler-btn scheduler-btn-active flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add task
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Dependency context menu */}
      {ctxMenu && (
        <DependencyContextMenu
          dependency={ctxMenu.dep}
          x={ctxMenu.x}
          y={ctxMenu.y}
          predName={taskMap.get(ctxMenu.dep.predecessor_task_uid)?.name ?? "?"}
          succName={taskMap.get(ctxMenu.dep.successor_task_uid)?.name ?? "?"}
          onChangeType={handleDepChangeType}
          onChangeLag={handleDepChangeLag}
          onDelete={handleDepDelete}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {rowMenu && (() => {
        // If the user right-clicked on a row that is part of an active
        // multi-selection, treat the menu as a bulk-actions menu so all
        // checked rows are affected at once. Otherwise it's a single-row
        // menu as before.
        const isBulk =
          selectedTaskUids.length > 1 &&
          selectedTaskUids.includes(rowMenu.task.task_uid);
        const targets = isBulk ? selectedTaskUids : [rowMenu.task.task_uid];
        const inspectionActive =
          isBulk
            ? targets.every((uid) => taskMap.get(uid)?.is_permit_inspection)
            : rowMenu.task.is_permit_inspection;
        const milestoneActive =
          isBulk
            ? targets.every((uid) => taskMap.get(uid)?.is_milestone)
            : rowMenu.task.is_milestone;
        return (
          <GridRowContextMenu
            x={rowMenu.x}
            y={rowMenu.y}
            task={rowMenu.task}
            bulkCount={isBulk ? targets.length : 0}
            inspectionActive={inspectionActive}
            milestoneActive={milestoneActive}
            onIndent={() => {
              if (isBulk) bulkIndent(targets);
              else handleIndentOutdent(rowMenu.task.task_uid, true);
              closeRowMenu();
            }}
            onOutdent={() => {
              if (isBulk) bulkOutdent(targets);
              else handleIndentOutdent(rowMenu.task.task_uid, false);
              closeRowMenu();
            }}
            onInsertAbove={() => insertTaskNear(rowMenu.task, "above")}
            onInsertBelow={() => insertTaskNear(rowMenu.task, "below")}
            onDelete={() => {
              requestDeleteTasks(targets);
              closeRowMenu();
            }}
            onSetMilestone={() => {
              if (isBulk) {
                bulkSetMilestone(targets, !milestoneActive);
                closeRowMenu();
              } else {
                toggleTaskMilestone(rowMenu.task);
              }
            }}
            onToggleInspection={() => {
              if (isBulk) {
                bulkSetFlag(
                  targets,
                  { is_permit_inspection: !inspectionActive },
                  inspectionActive
                    ? "Cleared inspection flag"
                    : "Set as Inspection"
                );
                closeRowMenu();
              } else {
                toggleTaskInspection(rowMenu.task);
              }
            }}
            onClose={closeRowMenu}
          />
        );
      })()}
      {shortcutPanelOpen && (
        <KeyboardCommandsPanel onClose={() => setShortcutPanelOpen(false)} />
      )}

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        commands={[
          // ── Navigation ─────────────────────────────────────
          {
            id: "scroll-to-today",
            title: "Scroll Gantt to today",
            category: "Navigation",
            shortcut: "T",
            keywords: ["now", "current"],
            run: scrollToToday,
          },
          {
            id: "show-shortcuts",
            title: "Show keyboard shortcuts",
            category: "Navigation",
            shortcut: "?",
            keywords: ["help", "keys", "cheatsheet"],
            run: () => setShortcutPanelOpen(true),
          },
          // ── Display ────────────────────────────────────────
          {
            id: "zoom-day",
            title: "Zoom — Day",
            category: "Display",
            keywords: ["timescale", "view"],
            run: () => setTimescale("day"),
          },
          {
            id: "zoom-week",
            title: "Zoom — Week",
            category: "Display",
            keywords: ["timescale", "view"],
            run: () => setTimescale("week"),
          },
          {
            id: "zoom-month",
            title: "Zoom — Month",
            category: "Display",
            keywords: ["timescale", "view"],
            run: () => setTimescale("month"),
          },
          {
            id: "zoom-quarter",
            title: "Zoom — Quarter",
            category: "Display",
            keywords: ["timescale", "view"],
            run: () => setTimescale("quarter"),
          },
          {
            id: "toggle-critical-path",
            title: showCriticalPath
              ? "Hide critical path"
              : "Show critical path",
            category: "Display",
            keywords: ["red", "cpm"],
            run: () => toggleCriticalPath(),
          },
          {
            id: "toggle-critical-only",
            title: showCriticalOnly
              ? "Show all tasks"
              : "Show critical tasks only",
            category: "Display",
            keywords: ["filter", "cpm"],
            run: () => toggleCriticalOnly(),
          },
          {
            id: "toggle-today-line",
            title: showTodayLine ? "Hide today line" : "Show today line",
            category: "Display",
            keywords: ["now", "indicator"],
            run: () => toggleTodayLine(),
          },
          {
            id: "toggle-details-panel",
            title: detailsPanelOpen
              ? "Close task details panel"
              : "Open task details panel",
            category: "Display",
            keywords: ["right side", "inspector"],
            run: () => openSidePanel("details"),
          },
          // ── Schedule ───────────────────────────────────────
          {
            id: "recalculate",
            title: "Recalculate schedule",
            category: "Schedule",
            hint: "Refresh dates from current calendar + dependency graph",
            keywords: ["refresh", "redo", "rerun"],
            run: () => recalculateMutation.mutate(),
            disabled: recalculateMutation.isPending,
          },
          {
            id: "save-baseline",
            title: "Save baseline",
            category: "Schedule",
            hint: "Snapshot current dates for variance tracking",
            keywords: ["snapshot", "freeze"],
            run: () => saveBaselineMutation.mutate(),
            disabled:
              saveBaselineMutation.isPending || tasks.length === 0,
          },
          {
            id: "toggle-baseline",
            title: showBaseline ? "Hide baseline" : "Show baseline",
            category: "Schedule",
            keywords: ["variance"],
            run: () => setShowBaseline((v) => !v),
            disabled: !baselineSnapshot,
          },
          // ── Edit ───────────────────────────────────────────
          {
            id: "add-task",
            title: "Add task at end",
            category: "Edit",
            keywords: ["new", "insert", "create"],
            run: () => createTaskMutation.mutate({
              name: "New Task",
              duration_minutes: effectiveHoursPerDay * 60,
            }),
            disabled: createTaskMutation.isPending,
          },
          {
            id: "undo",
            title: "Undo",
            category: "Edit",
            shortcut: "Ctrl+Z",
            run: () => {
              const entry = undo();
              if (entry) applyUndoEntry(entry, "undo");
            },
            disabled: undoCount === 0,
          },
          {
            id: "redo",
            title: "Redo",
            category: "Edit",
            shortcut: "Ctrl+Y",
            run: () => {
              const entry = redo();
              if (entry) applyUndoEntry(entry, "redo");
            },
            disabled: redoCount === 0,
          },
        ] satisfies PaletteCommand[]}
      />
      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          description={confirmDialog.description}
          confirmLabel={
            confirmDialog.kind === "tasks" ? "Delete" : "Delete View"
          }
          busy={
            deleteTaskMutation.isPending ||
            deleteTasksMutation.isPending ||
            deleteSavedViewMutation.isPending ||
            updateScheduleMutation.isPending
          }
          onCancel={() => setConfirmDialog(null)}
          onConfirm={confirmDeletion}
        />
      )}

      {/* ── Save as Template dialog ──────────────────────────── */}
      {saveTemplateOpen && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="scheduler-panel w-full max-w-md rounded-xl border border-[var(--sched-border-strong)] shadow-[var(--sched-shadow)]">
            {/* Header */}
            <div className="border-b border-[var(--sched-border)] px-5 py-4">
              <div className="text-base font-semibold text-[var(--sched-text)]">
                Save as Template
              </div>
              <div className="mt-1 text-sm text-[var(--sched-text-muted)]">
                Save this schedule as a reusable template for future projects.
              </div>
            </div>

            {/* Form */}
            <div className="flex flex-col gap-4 px-5 py-4">
              {/* Template Name */}
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-[var(--sched-text-muted)]">
                  Template Name <span className="text-red-400">*</span>
                </span>
                <input
                  type="text"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="e.g. Commercial Office Build"
                  maxLength={255}
                  autoFocus
                  className="scheduler-input h-9 rounded-md px-3 text-sm"
                />
              </label>

              {/* Category */}
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-[var(--sched-text-muted)]">
                  Category
                </span>
                <select
                  value={templateCategory}
                  onChange={(e) => setTemplateCategory(e.target.value)}
                  className="scheduler-select h-9 rounded-md px-2 text-sm font-semibold"
                >
                  <option value="Commercial">Commercial</option>
                  <option value="Residential">Residential</option>
                  <option value="Renovation">Renovation</option>
                  <option value="Infrastructure">Infrastructure</option>
                  <option value="Industrial">Industrial</option>
                  <option value="Interior">Interior</option>
                  <option value="Custom">Custom</option>
                </select>
              </label>

              {/* Description */}
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-[var(--sched-text-muted)]">
                  Description
                </span>
                <textarea
                  value={templateDesc}
                  onChange={(e) => setTemplateDesc(e.target.value)}
                  placeholder="Brief description of this template..."
                  maxLength={2000}
                  rows={3}
                  className="scheduler-input resize-none rounded-md px-3 py-2 text-sm"
                />
              </label>

              {/* Task count hint */}
              <div
                className="flex items-center gap-2 rounded-md px-3 py-2 text-xs"
                style={{
                  background: "rgba(45, 189, 182, 0.08)",
                  border: "1px solid rgba(45, 189, 182, 0.18)",
                  color: "var(--sched-text-muted)",
                }}
              >
                <CalendarDays className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--brand-teal, #2dbdb6)" }} />
                <span>
                  This template will include <strong className="text-[var(--sched-text)]">{tasks.length}</strong> task{tasks.length !== 1 ? "s" : ""} and <strong className="text-[var(--sched-text)]">{dependencies.length}</strong> dependenc{dependencies.length !== 1 ? "ies" : "y"}.
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 border-t border-[var(--sched-border)] px-5 py-4">
              <button
                type="button"
                onClick={() => setSaveTemplateOpen(false)}
                className="scheduler-toolbar-btn h-9 px-4"
                disabled={saveAsTemplateMutation.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!templateName.trim()) {
                    toast.error("Template name is required");
                    return;
                  }
                  saveAsTemplateMutation.mutate(
                    {
                      schedule_id: scheduleId,
                      name: templateName.trim(),
                      description: templateDesc.trim(),
                      category: templateCategory,
                    },
                    {
                      onSuccess: () => setSaveTemplateOpen(false),
                    }
                  );
                }}
                disabled={!templateName.trim() || saveAsTemplateMutation.isPending}
                className="scheduler-toolbar-btn h-9 px-4"
                style={{
                  background: "var(--brand-teal, #2dbdb6)",
                  color: "#fff",
                  border: "1px solid rgba(45, 189, 182, 0.4)",
                  opacity: !templateName.trim() ? 0.5 : 1,
                }}
              >
                {saveAsTemplateMutation.isPending ? "Saving..." : "Save Template"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Parent-child inclusion dialog ──────────────────── */}
      {parentChildPrompt && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="scheduler-panel w-full max-w-md rounded-xl border border-[var(--sched-border-strong)] shadow-[var(--sched-shadow)]">
            <div className="border-b border-[var(--sched-border)] px-5 py-4">
              <div className="text-base font-semibold text-[var(--sched-text)]">
                Include Child Tasks?
              </div>
              <div className="mt-1 text-sm text-[var(--sched-text-muted)]">
                {parentChildPrompt.parentUids.length === 1
                  ? "You selected a parent task that has children."
                  : `You selected ${parentChildPrompt.parentUids.length} parent tasks that have children.`}
                {" "}Would you like to include their child tasks in this view?
              </div>
            </div>

            <div className="px-5 py-3">
              <div
                className="rounded-md px-3 py-2 text-xs"
                style={{
                  background: "rgba(45, 189, 182, 0.08)",
                  border: "1px solid rgba(45, 189, 182, 0.18)",
                  color: "var(--sched-text-muted)",
                }}
              >
                {parentChildPrompt.parentUids.map((uid) => {
                  const t = taskMap.get(uid);
                  const childCount = getDescendantUids(uid).length;
                  return (
                    <div key={uid} className="py-0.5">
                      <span className="font-semibold text-[var(--sched-text)]">
                        {t?.name ?? uid.slice(0, 8)}
                      </span>
                      {" — "}{childCount} child{childCount !== 1 ? "ren" : ""}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--sched-border)] px-5 py-4">
              <button
                type="button"
                onClick={() => setParentChildPrompt(null)}
                className="scheduler-toolbar-btn h-9 px-4"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  // Save WITHOUT children — just the selected UIDs
                  parentChildPrompt.onResult([...parentChildPrompt.allSelected]);
                }}
                className="scheduler-toolbar-btn h-9 px-4"
                style={{
                  border: "1px solid var(--sched-border-strong)",
                }}
              >
                Parents Only
              </button>
              <button
                type="button"
                onClick={() => {
                  // Save WITH children — expand all parent UIDs
                  const expanded = new Set(parentChildPrompt.allSelected);
                  for (const pUid of parentChildPrompt.parentUids) {
                    for (const childUid of getDescendantUids(pUid)) {
                      expanded.add(childUid);
                    }
                  }
                  parentChildPrompt.onResult(Array.from(expanded));
                }}
                className="scheduler-toolbar-btn h-9 px-4"
                style={{
                  background: "var(--brand-teal, #2dbdb6)",
                  color: "#fff",
                  border: "1px solid rgba(45, 189, 182, 0.4)",
                }}
              >
                Include Children
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Full-workspace backdrop — blurs entire screen (table + gantt) when
          any panel is open. Floating action bar sits at z-index 40 above
          this z-28 layer so it stays fully clickable. */}
      {bottomSheetMode && (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            background: "rgba(0,0,0,0.28)",
            backdropFilter: "blur(3px)",
            WebkitBackdropFilter: "blur(3px)",
            zIndex: 28,
            cursor: "pointer",
            transition: "opacity 200ms ease",
          }}
          onClick={() => setActiveSidePanel(null)}
          title="Click to close panel"
        />
      )}

      {/* ── Panel bottom sheet ──
          Anchored under the Gantt chart only (left = ganttStartX).
          Does NOT overlap the task-name table column. */}
      {bottomSheetMode && sidePanelContent && (
        <div
          className="scheduler-bottom-sheet"
          style={{
            position: "absolute",
            left: ganttStartX,
            right: 0,
            bottom: 0,
            height: bottomSheetHeight,
            background: "var(--bg-panel)",
            borderTop: "2px solid var(--brand-teal)",
            borderLeft: "1px solid var(--border-default)",
            boxShadow: "0 -12px 40px rgba(0,0,0,0.40)",
            zIndex: 30,
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            animation: "sheet-rise 200ms cubic-bezier(.16,.84,.32,1) both",
          }}
        >
          <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
            {sidePanelContent}
          </div>
        </div>
      )}

      {/* ── Horizontal floating action bar ──
          Two separate pill groups: panel-openers left, row-actions right.
          Shifts up with the bottom sheet. Centered over the Gantt area. */}
      <div
        className="scheduler-floating-hbar"
        style={{
          position: "absolute",
          bottom: (bottomSheetMode ? bottomSheetHeight : 0) + 14,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 40,
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          transition: "bottom 220ms cubic-bezier(.16,.84,.32,1)",
          whiteSpace: "nowrap",
          userSelect: "none",
        }}
      >
        {/* ── GROUP 1: Panel openers ── */}
        <div className="scheduler-hbar-group">
          <button
            type="button"
            onClick={() => openSidePanel("progress")}
            disabled={!selectedTask}
            className={`scheduler-hbar-btn ${
              activeSidePanel === "details" || activeSidePanel === "progress" ? "is-active" : ""
            }`}
            title={selectedTask ? "Task details" : "Select a task first"}
          >
            <FileText className="h-4 w-4" />
            <span>Task</span>
          </button>
          <button
            type="button"
            onClick={() => openSidePanel("calendars")}
            className={`scheduler-hbar-btn ${activeSidePanel === "calendars" ? "is-active" : ""}`}
            title="Calendar Manager"
          >
            <CalendarDays className="h-4 w-4" />
            <span>Calendar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (recalculateMutation.isPending) return;
              const promise = recalculateMutation.mutateAsync();
              toast.promise(promise, {
                loading: "Recalculating schedule…",
                success: "Schedule recalculated",
                error: (err) =>
                  `Recalculation failed: ${
                    err instanceof Error ? err.message : "unknown error"
                  }`,
              });
            }}
            disabled={recalculateMutation.isPending}
            className="scheduler-hbar-btn"
            title="Recalculate Schedule — refresh start/finish dates from the current calendar"
          >
            <RefreshCw
              className={`h-4 w-4 ${recalculateMutation.isPending ? "animate-spin" : ""}`}
            />
            <span>Recalculate</span>
          </button>
          <button
            type="button"
            onClick={() => openSidePanel("links")}
            disabled={!selectedTask}
            className={`scheduler-hbar-btn ${activeSidePanel === "links" ? "is-active" : ""}`}
            title={selectedTask ? "Dependency Links" : "Select a task first"}
          >
            <Link2 className="h-4 w-4" />
            <span>Dependency</span>
          </button>
        </div>

        {/* ── GROUP 2: Row actions ── */}
        <div className="scheduler-hbar-group">
          <button
            type="button"
            onClick={handleAddTask}
            className="scheduler-hbar-btn scheduler-hbar-btn-accent"
            title="Add task"
          >
            <Plus className="h-4 w-4" />
            <span>Add Task</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (selectedTaskUids.length > 1) bulkIndent(selectedTaskUids);
              else if (selectedTaskUid) handleIndentOutdent(selectedTaskUid, true);
            }}
            disabled={!selectedTaskUid && selectedTaskUids.length === 0}
            className="scheduler-hbar-btn"
            title="Indent (Alt+Shift+Right)"
          >
            <IndentIncrease className="h-4 w-4" />
            <span>Indent</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (selectedTaskUids.length > 1) bulkOutdent(selectedTaskUids);
              else if (selectedTaskUid) handleIndentOutdent(selectedTaskUid, false);
            }}
            disabled={!selectedTaskUid && selectedTaskUids.length === 0}
            className="scheduler-hbar-btn"
            title="Outdent (Alt+Shift+Left)"
          >
            <IndentDecrease className="h-4 w-4" />
            <span>Outdent</span>
          </button>
          <button
            type="button"
            onClick={handleDeleteSelectedTask}
            disabled={selectedTaskUids.length === 0 && !selectedTaskUid}
            className="scheduler-hbar-btn scheduler-hbar-btn-danger"
            title="Delete task (Ctrl+Delete)"
          >
            <Trash2 className="h-4 w-4" />
            <span>Delete</span>
          </button>
          <button
            type="button"
            onClick={handleUndoClick}
            disabled={undoCount === 0}
            className="scheduler-hbar-btn"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-4 w-4" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            onClick={handleRedoClick}
            disabled={redoCount === 0}
            className="scheduler-hbar-btn"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="h-4 w-4" />
            <span>Redo</span>
          </button>
          <button
            type="button"
            onClick={() => reorderByDateMutation.mutate()}
            disabled={reorderByDateMutation.isPending || tasks.length === 0}
            className="scheduler-hbar-btn"
            title="Reorder tasks by start date"
          >
            <ArrowUpDown className="h-4 w-4" />
            <span>Reorder</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function KeyboardCommandsPanel({ onClose }: { onClose: () => void }) {
  const commandGroups = [
    {
      title: "Spreadsheet grid",
      items: [
        { keys: ["Arrow keys"], label: "Move the active cell across rows and columns" },
        { keys: ["Enter", "F2"], label: "Edit the focused cell" },
        { keys: ["Tab", "Shift", "Tab"], label: "Move to the next or previous field" },
        { keys: ["Alt", "Shift", "Right"], label: "Indent selected task" },
        { keys: ["Alt", "Shift", "Left"], label: "Outdent selected task" },
        { keys: ["Space"], label: "Expand or collapse a summary task" },
      ],
    },
    {
      title: "Gantt chart",
      items: [
        { keys: ["Left-drag empty space"], label: "Pan the timeline left or right" },
        { keys: ["Ctrl", "Click"], label: "Add or remove one task bar from the selection" },
        { keys: ["Ctrl", "Drag"], label: "Box-select multiple task bars" },
        { keys: ["Ctrl", "Right-drag"], label: "Box-select over task bars without moving them" },
        { keys: ["Drag selected bar"], label: "Relocate the whole selected group" },
        { keys: ["Ctrl/Alt", "Mouse wheel"], label: "Zoom the timeline in or out" },
      ],
    },
    {
      title: "Workspace",
      items: [
        { keys: ["Ctrl", "Z"], label: "Undo" },
        { keys: ["Ctrl", "Y"], label: "Redo" },
        { keys: ["Ctrl", "Delete"], label: "Delete selected task or group" },
        { keys: ["Esc"], label: "Clear selection and close panels" },
        { keys: ["Double-click splitter"], label: "Reset grid and Gantt split" },
      ],
    },
  ];

  return (
    <div
      className="scheduler-shortcuts-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard commands"
      onMouseDown={onClose}
    >
      <section
        className="scheduler-shortcuts-panel"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="scheduler-shortcuts-header">
          <div className="scheduler-shortcuts-icon">
            <Keyboard className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2>Keyboard Commands</h2>
            <p>Fast spreadsheet editing and Gantt navigation.</p>
          </div>
          <button
            type="button"
            className="scheduler-shortcuts-close"
            onClick={onClose}
            aria-label="Close keyboard commands"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="scheduler-shortcuts-grid">
          {commandGroups.map((group) => (
            <div key={group.title} className="scheduler-shortcuts-group">
              <h3>{group.title}</h3>
              <div className="scheduler-shortcuts-list">
                {group.items.map((item) => (
                  <div key={`${group.title}-${item.label}`} className="scheduler-shortcut-row">
                    <div className="scheduler-shortcut-keys">
                      {item.keys.map((key, index) => (
                        <span key={`${item.label}-${key}-${index}`} className="scheduler-shortcut-key">
                          {key}
                        </span>
                      ))}
                    </div>
                    <div className="scheduler-shortcut-label">{item.label}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function GridRowContextMenu({
  x,
  y,
  task,
  bulkCount = 0,
  inspectionActive = false,
  milestoneActive = false,
  onIndent,
  onOutdent,
  onInsertAbove,
  onInsertBelow,
  onDelete,
  onSetMilestone,
  onToggleInspection,
  onClose,
}: {
  x: number;
  y: number;
  task: Task;
  /** When > 0, the menu acts on a multi-selection of this many tasks
   *  (the right-clicked row is one of them). The header & action labels
   *  reflect the batch size. */
  bulkCount?: number;
  inspectionActive?: boolean;
  milestoneActive?: boolean;
  onIndent: () => void;
  onOutdent: () => void;
  onInsertAbove: () => void;
  onInsertBelow: () => void;
  onDelete: () => void;
  onSetMilestone: () => void;
  onToggleInspection: () => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  // After mount, measure the menu and flip it so it always stays inside
  // the viewport — right-clicking the last task no longer hides options
  // below the bottom edge.
  const [adjusted, setAdjusted] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    let left = x;
    let top = y;
    if (top + rect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - rect.height - margin);
    }
    if (left + rect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - rect.width - margin);
    }
    if (left !== adjusted.left || top !== adjusted.top) {
      setAdjusted({ left, top });
    }
    // Only re-measure when the requested anchor changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y]);

  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [onClose]);

  const itemClass = "scheduler-context-item";

  return (
    <div
      ref={menuRef}
      className="scheduler-context-menu fixed z-50 min-w-[180px] py-1"
      style={{ left: adjusted.left, top: adjusted.top }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="border-b border-[var(--sched-border)] px-3 py-2 text-[11px] font-bold uppercase scheduler-subtle">
        {bulkCount > 0
          ? `${bulkCount} tasks selected`
          : `Task ${task.display_id}`}
      </div>
      {bulkCount === 0 && (
        <>
          <button className={itemClass} onClick={onInsertAbove}>
            Insert Above
          </button>
          <button className={itemClass} onClick={onInsertBelow}>
            Insert Below
          </button>
        </>
      )}
      <button className={itemClass} onClick={onIndent}>
        {bulkCount > 0 ? `Indent ${bulkCount} tasks` : "Indent"}
      </button>
      <button className={itemClass} onClick={onOutdent}>
        {bulkCount > 0 ? `Outdent ${bulkCount} tasks` : "Outdent"}
      </button>
      <div
        className="my-1 mx-2"
        style={{ height: 1, background: "var(--sched-border)" }}
      />
      <button className={itemClass} onClick={onSetMilestone}>
        {bulkCount > 0
          ? milestoneActive
            ? `Clear Milestone on ${bulkCount}`
            : `Set ${bulkCount} as Milestone`
          : milestoneActive
          ? "Clear Milestone"
          : "Set as Milestone"}
      </button>
      <button
        className={itemClass}
        onClick={onToggleInspection}
        title={
          bulkCount > 0
            ? inspectionActive
              ? "Clear inspection flag for selected tasks"
              : "Mark selected tasks as inspection"
            : task.is_permit_inspection
            ? "Clear inspection flag"
            : "Mark task as inspection"
        }
      >
        {bulkCount > 0
          ? `🔍 Set ${bulkCount} as Inspection`
          : task.is_permit_inspection
          ? "🔍 Inspection (active)"
          : "Set as Inspection"}
      </button>
      <div
        className="my-1 mx-2"
        style={{ height: 1, background: "var(--sched-border)" }}
      />
      <button className={`${itemClass} text-red-300`} onClick={onDelete}>
        {bulkCount > 0 ? `Delete ${bulkCount} tasks` : "Delete"}
      </button>
    </div>
  );
}

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="scheduler-panel w-full max-w-md rounded-xl border border-[var(--sched-border-strong)] shadow-[var(--sched-shadow)]">
        <div className="border-b border-[var(--sched-border)] px-5 py-4">
          <div className="text-base font-semibold text-[var(--sched-text)]">
            {title}
          </div>
          <div className="mt-1 text-sm text-[var(--sched-text-muted)]">
            {description}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4">
          <button
            type="button"
            onClick={onCancel}
            className="scheduler-toolbar-btn h-9 px-4"
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="scheduler-toolbar-btn scheduler-btn-danger h-9 px-4"
            style={{
              background: "rgba(220,38,38,0.12)",
              borderColor: "rgba(220,38,38,0.32)",
              color: "var(--color-error)",
            }}
            disabled={busy}
          >
            {busy ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="scheduler-select h-8 w-full rounded px-2 text-xs font-semibold"
      title={`Filter by ${label}`}
    >
      <option value="">{label}</option>
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}

function QuickToggle({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-8 rounded-full px-2.5 text-xs font-semibold ring-1 transition ${
        active ? "scheduler-btn-active" : "scheduler-btn scheduler-input"
      }`}
    >
      {label}
    </button>
  );
}

function RangeFilter({
  label,
  min,
  max,
  onMin,
  onMax,
}: {
  label: string;
  min: string;
  max: string;
  onMin: (value: string) => void;
  onMax: (value: string) => void;
}) {
  return (
    <label className="scheduler-input flex h-8 items-center gap-1 rounded px-2 text-[11px] font-semibold">
      {label}
      <input
        type="number"
        value={min}
        onChange={(e) => onMin(e.target.value)}
        placeholder="min"
        className="w-10 bg-transparent text-right text-xs outline-none"
      />
      <span>-</span>
      <input
        type="number"
        value={max}
        onChange={(e) => onMax(e.target.value)}
        placeholder="max"
        className="w-10 bg-transparent text-right text-xs outline-none"
      />
    </label>
  );
}
