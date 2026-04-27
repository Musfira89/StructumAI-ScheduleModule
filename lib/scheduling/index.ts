// ═══════════════════════════════════════════════════════════════
// SCHEDULING ENGINE — barrel export
// All exports from this directory are PURE FUNCTIONS.
// They can run in Web Worker (frontend) or Node.js (backend).
// No DB access, no DOM, no side effects.
// ═══════════════════════════════════════════════════════════════

export { parsePredecessorString, formatPredecessorString } from "./predecessor-parser";
export { checkForCycles, topologicalSort } from "./cycle-detection";
export {
  addWorkingMinutes,
  getWorkingMinutesBetween,
  getWorkingWindows,
  isWorkingDay,
  getWorkingMinutesInDay,
  snapToWorkingStart,
  toMinutes,
  fromMinutes,
  type CalendarData,
} from "./calendar-resolver";
export { forwardPassFull } from "./forward-pass";
export {
  computeSummaryRollups,
  detectSummaryTasks,
  getAncestorChain,
} from "./summary-rollup";
export {
  recalculateAll,
  recalculateFromTask,
  type EngineInput,
  type EngineResult,
  type TaskPatch,
  type DependencyDrivingPatch,
  type EngineWarning,
} from "./scheduling-engine";
