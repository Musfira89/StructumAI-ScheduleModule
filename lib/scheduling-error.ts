// ═══════════════════════════════════════════════════════════════
// SCHEDULING ERROR — typed domain error with a machine-readable code
//
// Use this instead of plain Error in scheduling services so that
// controllers can classify errors by .code rather than by fragile
// substring matching on .message.
// ═══════════════════════════════════════════════════════════════

export type SchedulingErrorCode =
  | "INVALID_PREDECESSOR"
  | "TASK_NOT_FOUND"
  | "SCHEDULE_NOT_FOUND"
  | "SELF_DEPENDENCY"
  | "CIRCULAR_DEPENDENCY"
  | "UNPROCESSABLE";

export class SchedulingError extends Error {
  readonly code: SchedulingErrorCode;

  constructor(message: string, code: SchedulingErrorCode) {
    super(message);
    this.name = "SchedulingError";
    this.code = code;
  }
}
