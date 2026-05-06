import { queryDb } from "./repo-db";

export type ImportJobStatus = "queued" | "processing" | "completed" | "failed";

export interface ImportJob {
  id: string;
  schedule_id: string;
  tenant_id: string;
  project_id: string;
  status: ImportJobStatus;
  progress: number;
  filename: string;
  file_key: string | null;
  content_type: string | null;
  mode: string;
  preview_rows: Record<string, unknown>[];
  detected_fields: string[];
  mapping: Record<string, string>;
  result: Record<string, unknown>;
  warnings: string[];
  errors: string[];
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

type JobUpdate = Partial<
  Pick<
    ImportJob,
    | "status"
    | "progress"
    | "file_key"
    | "content_type"
    | "preview_rows"
    | "detected_fields"
    | "mapping"
    | "result"
    | "warnings"
    | "errors"
    | "completed_at"
  >
>;

function mapImportJob(row: Record<string, unknown>): ImportJob {
  return {
    id: String(row.id),
    schedule_id: String(row.schedule_id),
    tenant_id: String(row.tenant_id),
    project_id: String(row.project_id),
    status: String(row.status) as ImportJobStatus,
    progress: Number(row.progress ?? 0),
    filename: String(row.filename),
    file_key: row.file_key == null ? null : String(row.file_key),
    content_type: row.content_type == null ? null : String(row.content_type),
    mode: String(row.mode ?? "import"),
    preview_rows: Array.isArray(row.preview_rows) ? (row.preview_rows as Record<string, unknown>[]) : [],
    detected_fields: Array.isArray(row.detected_fields) ? row.detected_fields.map(String) : [],
    mapping:
      row.mapping && typeof row.mapping === "object" && !Array.isArray(row.mapping)
        ? (row.mapping as Record<string, string>)
        : {},
    result:
      row.result && typeof row.result === "object" && !Array.isArray(row.result)
        ? (row.result as Record<string, unknown>)
        : {},
    warnings: Array.isArray(row.warnings) ? row.warnings.map(String) : [],
    errors: Array.isArray(row.errors) ? row.errors.map(String) : [],
    created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    completed_at:
      row.completed_at == null
        ? null
        : row.completed_at instanceof Date
        ? row.completed_at.toISOString()
        : String(row.completed_at),
  };
}

export const importJobsRepository = {
  async create(input: {
    schedule_id: string;
    tenant_id: string;
    project_id: string;
    filename: string;
    file_key?: string | null;
    content_type?: string | null;
    mode?: string;
  }): Promise<ImportJob> {
    const { rows } = await queryDb(
      `
        INSERT INTO schedule_import_jobs (
          schedule_id, tenant_id, project_id, status, progress, filename,
          file_key, content_type, mode, preview_rows, detected_fields, mapping,
          result, warnings, errors, completed_at
        ) VALUES (
          $1, $2, $3, 'queued', 0, $4,
          $5, $6, $7, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb,
          '{}'::jsonb, '[]'::jsonb, '[]'::jsonb, NULL
        )
        RETURNING *
      `,
      [
        input.schedule_id,
        input.tenant_id,
        input.project_id,
        input.filename,
        input.file_key ?? null,
        input.content_type ?? null,
        input.mode ?? "import",
      ]
    );
    return mapImportJob(rows[0]);
  },

  async findById(tenantId: string, scheduleId: string, jobId: string): Promise<ImportJob | null> {
    const { rows } = await queryDb(
      `
        SELECT *
        FROM schedule_import_jobs
        WHERE id = $1
          AND tenant_id = $2
          AND schedule_id = $3
        LIMIT 1
      `,
      [jobId, tenantId, scheduleId]
    );
    return rows[0] ? mapImportJob(rows[0]) : null;
  },

  async update(jobId: string, patch: JobUpdate): Promise<ImportJob | null> {
    const fields: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown, caster = "") => {
      fields.push(`${column} = $${fields.length + 1}${caster}`);
      values.push(value);
    };

    if (patch.status !== undefined) set("status", patch.status);
    if (patch.progress !== undefined) set("progress", patch.progress);
    if (patch.file_key !== undefined) set("file_key", patch.file_key ?? null);
    if (patch.content_type !== undefined) set("content_type", patch.content_type ?? null);
    if (patch.preview_rows !== undefined) set("preview_rows", JSON.stringify(patch.preview_rows), "::jsonb");
    if (patch.detected_fields !== undefined) {
      set("detected_fields", JSON.stringify(patch.detected_fields), "::jsonb");
    }
    if (patch.mapping !== undefined) set("mapping", JSON.stringify(patch.mapping), "::jsonb");
    if (patch.result !== undefined) set("result", JSON.stringify(patch.result), "::jsonb");
    if (patch.warnings !== undefined) set("warnings", JSON.stringify(patch.warnings), "::jsonb");
    if (patch.errors !== undefined) set("errors", JSON.stringify(patch.errors), "::jsonb");
    if (patch.completed_at !== undefined) set("completed_at", patch.completed_at ?? null);

    if (fields.length === 0) {
      const { rows } = await queryDb(`SELECT * FROM schedule_import_jobs WHERE id = $1 LIMIT 1`, [jobId]);
      return rows[0] ? mapImportJob(rows[0]) : null;
    }

    const { rows } = await queryDb(
      `
        UPDATE schedule_import_jobs
        SET ${fields.join(", ")}
        WHERE id = $${fields.length + 1}
        RETURNING *
      `,
      [...values, jobId]
    );
    return rows[0] ? mapImportJob(rows[0]) : null;
  },
};
