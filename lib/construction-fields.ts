import type { Task } from "@/types";

type ConstructionField =
  | "area"
  | "trade"
  | "zone"
  | "building"
  | "level_floor"
  | "work_package"
  | "responsible_company";

export function getConstructionFieldValue(
  task: Task,
  taskMap: Map<string, Task>,
  field: ConstructionField
) {
  let current: Task | undefined = task;
  while (current) {
    const value = current[field];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
    current = current.parent_id ? taskMap.get(current.parent_id) : undefined;
  }
  return "";
}
