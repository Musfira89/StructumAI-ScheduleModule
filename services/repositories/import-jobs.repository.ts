import { mutateData, nowIso, readData } from "@/hooks";
import { v4 as uuidv4 } from "uuid";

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
    return mutateData(async (data) => {
      const now = nowIso();
      const job: ImportJob = {
        id: uuidv4(),
        schedule_id: input.schedule_id,
        tenant_id: input.tenant_id,
        project_id: input.project_id,
        status: "queued",
        progress: 0,
        filename: input.filename,
        file_key: input.file_key ?? null,
        content_type: input.content_type ?? null,
        mode: input.mode ?? "import",
        preview_rows: [],
        detected_fields: [],
        mapping: {},
        result: {},
        warnings: [],
        errors: [],
        created_at: now,
        updated_at: now,
        completed_at: null,
      };
      data.importJobs.push(job);
      return job;
    });
  },

  async findById(tenantId: string, scheduleId: string, jobId: string): Promise<ImportJob | null> {
    const data = await readData();
    return (
      data.importJobs.find(
        (job) => job.id === jobId && job.tenant_id === tenantId && job.schedule_id === scheduleId
      ) ?? null
    );
  },

  async update(jobId: string, patch: JobUpdate): Promise<ImportJob | null> {
    return mutateData(async (data) => {
      const job = data.importJobs.find((entry) => entry.id === jobId);
      if (!job) return null;
      Object.assign(job, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)));
      job.updated_at = nowIso();
      return job;
    });
  },
};
