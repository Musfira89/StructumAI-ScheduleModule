import { v4 as uuidv4 } from "uuid";
import { checkForCycles, parsePredecessorString } from "@/lib/scheduling";
import { computeEffectiveHoursPerDay } from "@/lib/scheduling/calendar-resolver";
import { tasksRepository } from "@/services/repositories/tasks.repository";
import { dependenciesRepository } from "@/services/repositories/dependencies.repository";
import { calendarsRepository } from "@/services/repositories/calendars.repository";
import { baselinesRepository } from "@/services/repositories/baselines.repository";
import { importJobsRepository, type ImportJob } from "@/services/repositories/import-jobs.repository";
import { recalculateSchedule } from "@/services/recalc.service";
import { createDownloadUrl, getObjectBuffer, putObjectBuffer } from "./s3-storage";
import {
  buildUnsupportedColumnWarnings,
  exportHeader,
  inferMapping,
  parseImportFile,
  parseImportedBool,
  parseImportedDate,
  parseImportedDuration,
  readMapped,
  toCsv,
  toXlsx,
  valueForExport,
  type ImportMapping,
} from "./file-format";
import type { Dependency, LagUnit, LinkType, Task, TaskUpdate } from "@/types";

type ExportFormat = "csv" | "xlsx" | "json" | "pdf";

export interface ImportPreviewResult {
  job: ImportJob;
  fields: string[];
  rows: Record<string, string>[];
  mapping: ImportMapping;
  warnings: string[];
  errors: string[];
}

export async function createImportPreview(input: {
  scheduleId: string;
  tenantId: string;
  projectId: string;
  file: File;
}): Promise<ImportPreviewResult> {
  const buffer = Buffer.from(await input.file.arrayBuffer());
  const parsed = await parseImportFile(buffer, input.file.name, input.file.type);
  const mapping = inferMapping(parsed.fields);
  const warnings = [
    ...parsed.warnings,
    ...(!mapping.name ? ["Map a Task Name column before confirming import."] : []),
    ...buildUnsupportedColumnWarnings(parsed.fields, mapping),
  ];
  const errors = parsed.rows.length === 0 ? ["Import file has no task rows."] : [];
  const jobId = uuidv4();
  const key = `imports/${input.scheduleId}/${jobId}/${sanitizeFileName(input.file.name)}`;

  await putObjectBuffer(
    key,
    buffer,
    input.file.type || "application/octet-stream"
  );

  let job = await importJobsRepository.create({
    schedule_id: input.scheduleId,
    tenant_id: input.tenantId,
    project_id: input.projectId,
    filename: input.file.name,
    file_key: key,
    content_type: input.file.type || "application/octet-stream",
    mode: "import",
  });

  job = (await importJobsRepository.update(job.id, {
    status: errors.length > 0 ? "failed" : "queued",
    progress: errors.length > 0 ? 100 : 25,
    preview_rows: parsed.rows.slice(0, 50),
    detected_fields: parsed.fields,
    mapping,
    warnings,
    errors,
    result: { total_rows: parsed.rows.length },
    completed_at: errors.length > 0 ? new Date().toISOString() : null,
  })) ?? job;

  return {
    job,
    fields: parsed.fields,
    rows: parsed.rows.slice(0, 20),
    mapping,
    warnings,
    errors,
  };
}

export async function commitImport(input: {
  scheduleId: string;
  tenantId: string;
  projectId: string;
  jobId: string;
  mapping: ImportMapping;
  hoursPerDay?: number;
}) {
  const job = await importJobsRepository.findById(
    input.tenantId,
    input.scheduleId,
    input.jobId
  );
  if (!job) throw new Error("Import job not found");
  if (!job.file_key) throw new Error("Import job has no uploaded file");

  await importJobsRepository.update(job.id, {
    status: "processing",
    progress: 35,
    mapping: input.mapping,
    errors: [],
  });

  try {
    const buffer = await getObjectBuffer(job.file_key);
    const parsed = await parseImportFile(buffer, job.filename, job.content_type);
    const hoursPerDay = await resolveHoursPerDay(
      input.tenantId,
      input.projectId,
      input.hoursPerDay
    );
    const rowErrors = validateRows(parsed.rows, input.mapping, hoursPerDay);
    if (rowErrors.length > 0) {
      const failed = await importJobsRepository.update(job.id, {
        status: "failed",
        progress: 100,
        errors: rowErrors,
        completed_at: new Date().toISOString(),
      });
      return failed ?? job;
    }

    const result = await importRows({
      rows: parsed.rows,
      mapping: input.mapping,
      scheduleId: input.scheduleId,
      tenantId: input.tenantId,
      projectId: input.projectId,
      hoursPerDay,
    });

    await importJobsRepository.update(job.id, { progress: 90 });
    await recalculateSchedule(input.scheduleId);

    return (await importJobsRepository.update(job.id, {
      status: "completed",
      progress: 100,
      warnings: [...parsed.warnings, ...result.warnings],
      errors: result.errors,
      result: {
        total_rows: parsed.rows.length,
        created_tasks: result.createdTasks,
        created_dependencies: result.createdDependencies,
        skipped_dependencies: result.skippedDependencies,
      },
      completed_at: new Date().toISOString(),
    })) ?? job;
  } catch (err) {
    return (await importJobsRepository.update(job.id, {
      status: "failed",
      progress: 100,
      errors: [(err as Error).message],
      completed_at: new Date().toISOString(),
    })) ?? job;
  }
}

async function importRows(input: {
  rows: Record<string, string>[];
  mapping: ImportMapping;
  scheduleId: string;
  tenantId: string;
  projectId: string;
  hoursPerDay: number;
}) {
  const warnings = buildUnsupportedColumnWarnings(
    Array.from(new Set(input.rows.flatMap((row) => Object.keys(row)))),
    input.mapping
  );
  const errors: string[] = [];
  const created: Task[] = [];
  const sourceIdToUid = new Map<number, string>();
  const sourceIdToNewDisplayId = new Map<number, number>();
  const stackByLevel = new Map<number, Task>();
  const nextIds = await tasksRepository.getNextIds(input.scheduleId);

  for (let i = 0; i < input.rows.length; i++) {
    const row = input.rows[i];
    const rowNumber = i + 2;
    const name = readMapped(row, input.mapping, "name") || `Imported Task ${i + 1}`;
    const sourceId = Number(readMapped(row, input.mapping, "display_id")) || i + 1;
    const wbs = readMapped(row, input.mapping, "wbs");
    const outlineLevelRaw = Number(readMapped(row, input.mapping, "outline_level"));
    const outlineLevel = Number.isFinite(outlineLevelRaw) && outlineLevelRaw > 0
      ? outlineLevelRaw - 1
      : wbs
      ? Math.max(0, wbs.split(".").filter(Boolean).length - 1)
      : 0;
    const parent = outlineLevel > 0 ? stackByLevel.get(outlineLevel - 1) : null;
    const isMilestone = parseImportedBool(readMapped(row, input.mapping, "is_milestone"));
    const start = parseImportedDate(readMapped(row, input.mapping, "start"));
    const finish = parseImportedDate(readMapped(row, input.mapping, "finish"));
    let duration = parseImportedDuration(readMapped(row, input.mapping, "duration"), input.hoursPerDay);

    if ((duration === null || duration === 0) && start && finish && !isMilestone) {
      duration = deriveDurationFromDates(start, finish, input.hoursPerDay);
    }
    if (duration === null) {
      duration = isMilestone ? 0 : input.hoursPerDay * 60;
    }

    const task = await tasksRepository.create(input.scheduleId, input.tenantId, input.projectId, {
      display_id: nextIds.displayId + i,
      sort_order: nextIds.sortOrder + i,
      outline_level: Math.max(0, outlineLevel),
      parent_id: parent?.task_uid ?? null,
      name,
      duration_minutes: isMilestone ? 0 : duration,
      is_milestone: isMilestone,
      start_at: start,
      constraint_type: start ? "SNET" : "ASAP",
      constraint_date: start,
      deadline: parseImportedDate(readMapped(row, input.mapping, "deadline")),
      area: emptyToNull(readMapped(row, input.mapping, "area")),
      trade: emptyToNull(readMapped(row, input.mapping, "trade")),
      zone: emptyToNull(readMapped(row, input.mapping, "zone")),
      building: emptyToNull(readMapped(row, input.mapping, "building")),
      level_floor: emptyToNull(readMapped(row, input.mapping, "level_floor")),
      work_package: emptyToNull(readMapped(row, input.mapping, "work_package")),
      responsible_company: emptyToNull(readMapped(row, input.mapping, "responsible_company")),
      is_long_lead: parseImportedBool(readMapped(row, input.mapping, "is_long_lead")),
      is_permit_inspection: parseImportedBool(readMapped(row, input.mapping, "is_permit_inspection")),
    });

    const progressPatch = buildProgressPatch(row, input.mapping, input.hoursPerDay);
    if (Object.keys(progressPatch).length > 0) {
      const updated = await tasksRepository.update(task.task_uid, progressPatch);
      created.push(updated ?? task);
    } else {
      created.push(task);
    }

    sourceIdToUid.set(sourceId, task.task_uid);
    sourceIdToNewDisplayId.set(sourceId, task.display_id);
    stackByLevel.set(Math.max(0, outlineLevel), task);
  }

  await tasksRepository.renumberDisplayIds(input.scheduleId);
  const freshTasks = await tasksRepository.findBySchedule(input.scheduleId);
  const existingDeps = await dependenciesRepository.findBySchedule(input.scheduleId);
  const importedByUid = new Map(freshTasks.map((task) => [task.task_uid, task]));
  for (const [sourceId, uid] of sourceIdToUid.entries()) {
    const fresh = importedByUid.get(uid);
    if (fresh) sourceIdToNewDisplayId.set(sourceId, fresh.display_id);
  }

  const displayToUid = new Map(freshTasks.map((task) => [task.display_id, task.task_uid]));
  let createdDependencies = 0;
  let skippedDependencies = 0;
  const simulatedDeps: Pick<Dependency, "predecessor_task_uid" | "successor_task_uid">[] =
    existingDeps.map((dep) => ({
      predecessor_task_uid: dep.predecessor_task_uid,
      successor_task_uid: dep.successor_task_uid,
    }));

  for (let i = 0; i < input.rows.length; i++) {
    const row = input.rows[i];
    const sourceId = Number(readMapped(row, input.mapping, "display_id")) || i + 1;
    const successorUid = sourceIdToUid.get(sourceId);
    const predecessors = readMapped(row, input.mapping, "predecessors");
    if (!successorUid || !predecessors) continue;

    const rewritten = rewritePredecessorString(predecessors, sourceIdToNewDisplayId);
    const parsed = parsePredecessorString(rewritten);
    if (parsed.errors.length > 0) {
      skippedDependencies++;
      warnings.push(`Row ${i + 2}: ${parsed.errors.join("; ")}`);
      continue;
    }

    for (const pred of parsed.predecessors) {
      const predecessorUid = displayToUid.get(pred.display_id);
      if (!predecessorUid) {
        skippedDependencies++;
        warnings.push(`Row ${i + 2}: predecessor ID ${pred.display_id} not found.`);
        continue;
      }
      if (predecessorUid === successorUid) {
        skippedDependencies++;
        warnings.push(`Row ${i + 2}: skipped self-dependency.`);
        continue;
      }

      const simulated = [
        ...simulatedDeps,
        { predecessor_task_uid: predecessorUid, successor_task_uid: successorUid },
      ];
      const cycle = checkForCycles(simulated);
      if (cycle.has_cycle) {
        skippedDependencies++;
        warnings.push(`Row ${i + 2}: skipped dependency that creates a cycle.`);
        continue;
      }

      await dependenciesRepository.create(input.scheduleId, input.tenantId, input.projectId, {
        predecessor_task_uid: predecessorUid,
        successor_task_uid: successorUid,
        link_type: pred.link_type as LinkType,
        lag_value: pred.lag_value,
        lag_unit: pred.lag_unit as LagUnit,
      });
      simulatedDeps.push({ predecessor_task_uid: predecessorUid, successor_task_uid: successorUid });
      createdDependencies++;
    }
  }

  return {
    createdTasks: created.length,
    createdDependencies,
    skippedDependencies,
    warnings,
    errors,
  };
}

function validateRows(rows: Record<string, string>[], mapping: ImportMapping, hoursPerDay: number) {
  const errors: string[] = [];
  if (!mapping.name) errors.push("Task Name mapping is required.");
  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    if (mapping.name && !readMapped(row, mapping, "name")) {
      errors.push(`Row ${rowNumber}: task name is required.`);
    }
    for (const field of ["start", "finish", "deadline", "actual_start", "actual_finish"] as const) {
      const value = readMapped(row, mapping, field);
      if (value && !parseImportedDate(value)) errors.push(`Row ${rowNumber}: invalid ${field} date.`);
    }
    const duration = readMapped(row, mapping, "duration");
    if (duration && parseImportedDuration(duration, hoursPerDay) === null) {
      errors.push(`Row ${rowNumber}: invalid duration.`);
    }
    const percent = readMapped(row, mapping, "percent_complete");
    if (percent && (Number(percent) < 0 || Number(percent) > 100 || Number.isNaN(Number(percent)))) {
      errors.push(`Row ${rowNumber}: percent complete must be 0-100.`);
    }
  });
  return errors.slice(0, 100);
}

function buildProgressPatch(
  row: Record<string, string>,
  mapping: ImportMapping,
  hoursPerDay: number
): TaskUpdate {
  const patch: TaskUpdate = {};
  const pct = readMapped(row, mapping, "percent_complete");
  if (pct) patch.percent_complete = Math.max(0, Math.min(100, Number(pct) || 0));

  const actualStart = parseImportedDate(readMapped(row, mapping, "actual_start"));
  const actualFinish = parseImportedDate(readMapped(row, mapping, "actual_finish"));
  if (actualStart) patch.actual_start = actualStart;
  if (actualFinish) {
    patch.actual_finish = actualFinish;
    patch.percent_complete = 100;
    patch.remaining_minutes = 0;
  }

  const remaining = readMapped(row, mapping, "remaining_duration");
  if (remaining) {
    const minutes = parseImportedDuration(remaining, hoursPerDay);
    if (minutes !== null) patch.remaining_minutes = minutes;
  }
  return patch;
}

export async function exportSchedule(input: {
  scheduleId: string;
  tenantId: string;
  projectId: string;
  format: ExportFormat;
  columns: string[];
  taskUids?: string[];
  hoursPerDay?: number;
}) {
  const tasks = await tasksRepository.findBySchedule(input.scheduleId);
  const dependencies = await dependenciesRepository.findBySchedule(input.scheduleId);
  const baselineSnapshot = await baselinesRepository.findPrimary(input.scheduleId);
  const taskMap = new Map(tasks.map((task) => [task.task_uid, task]));
  const baselineTaskMap = new Map(
    (baselineSnapshot?.tasks ?? []).map((task) => [task.task_uid, task])
  );
  const allowedUids = input.taskUids?.length ? new Set(input.taskUids) : null;
  const selectedTasks = allowedUids ? tasks.filter((task) => allowedUids.has(task.task_uid)) : tasks;
  const hoursPerDay = await resolveHoursPerDay(input.tenantId, input.projectId, input.hoursPerDay);
  const columns = input.columns.length > 0 ? input.columns : ["display_id", "wbs", "name", "duration", "start", "finish", "predecessors"];

  const exportRows = selectedTasks.map((task) => {
    const row: Record<string, unknown> = {};
    for (const field of columns) {
      row[exportHeader(field)] = valueForExport(
        field,
        task,
        tasks,
        dependencies,
        taskMap,
        baselineTaskMap,
        hoursPerDay
      );
    }
    return row;
  });

  // PDF is handled separately in the controller (it streams the PDF
  // bytes back to the browser directly so users get a regular file
  // download instead of a presigned S3 link). Anyone calling this
  // service with format="pdf" is a programming error.
  if (input.format === "pdf") {
    throw new Error(
      "PDF export goes through importExportController.export directly, not exportSchedule()."
    );
  }

  let body: Buffer;
  let extension: string;
  let contentType: string;
  if (input.format === "json") {
    body = Buffer.from(JSON.stringify(exportRows, null, 2), "utf8");
    extension = "json";
    contentType = "application/json";
  } else if (input.format === "xlsx") {
    body = await toXlsx(exportRows);
    extension = "xlsx";
    contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  } else {
    body = Buffer.from(toCsv(exportRows), "utf8");
    extension = "csv";
    contentType = "text/csv";
  }

  const key = `exports/${input.scheduleId}/${Date.now()}-schedule-export.${extension}`;
  await putObjectBuffer(key, body, contentType);
  const downloadUrl = await createDownloadUrl(key);
  return {
    key,
    download_url: downloadUrl,
    format: input.format,
    rows: exportRows.length,
    columns: columns.length,
  };
}

async function resolveHoursPerDay(tenantId: string, projectId: string, fallback?: number) {
  if (fallback) return fallback;
  const calendar = await calendarsRepository.findDefault(tenantId, projectId);
  if (!calendar) return 8;
  // Mirror the engine's derivation so import/export use the same "1d
  // = one full calendar working day" semantics. Otherwise a "1d"
  // duration written by the engine would round-trip as a different
  // number of minutes after re-importing.
  const stored = Number(calendar.hours_per_day);
  return computeEffectiveHoursPerDay(calendar.workweek, stored || 8);
}

function rewritePredecessorString(input: string, sourceIdToNewDisplayId: Map<number, number>) {
  return input.replace(/\b(\d+)(?=\s*(?:FS|SS|FF|SF|[,+-]|$))/gi, (match) => {
    const source = Number(match);
    return String(sourceIdToNewDisplayId.get(source) ?? source);
  });
}

function deriveDurationFromDates(start: string, finish: string, hoursPerDay: number) {
  const startDate = new Date(start);
  const finishDate = new Date(finish);
  const ms = finishDate.getTime() - startDate.getTime();
  if (ms <= 0) return 0;
  const days = Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)));
  return days * hoursPerDay * 60;
}

function emptyToNull(value: string) {
  return value.trim() ? value.trim() : null;
}

function sanitizeFileName(name: string) {
  return name.replace(/[^a-z0-9._-]/gi, "_").slice(0, 120);
}
