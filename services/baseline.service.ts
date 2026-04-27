import { baselinesRepository } from "@/services/repositories/baselines.repository";
import { putObjectBuffer } from "@/services/import-export/s3-storage";
import type { BaselineSnapshot } from "@/types";

export async function getPrimaryBaseline(scheduleId: string) {
  return baselinesRepository.findPrimary(scheduleId);
}

export async function savePrimaryBaseline(input: {
  scheduleId: string;
  tenantId: string;
  projectId: string;
  name?: string;
}): Promise<BaselineSnapshot> {
  const snapshot = await baselinesRepository.savePrimary({
    scheduleId: input.scheduleId,
    tenantId: input.tenantId,
    projectId: input.projectId,
    name: input.name?.trim() || "Primary Baseline",
  });

  const key = `baselines/${input.scheduleId}/${snapshot.baseline.baseline_id}.json`;
  await putObjectBuffer(
    key,
    Buffer.from(JSON.stringify(snapshot, null, 2), "utf8"),
    "application/json"
  );
  await baselinesRepository.updateS3Key(snapshot.baseline.baseline_id, key);

  return {
    baseline: { ...snapshot.baseline, s3_key: key },
    tasks: snapshot.tasks,
  };
}
