"use client";

// ═══════════════════════════════════════════════════════════════
// CONNECTOR DRAG LINE — Rubber-band line during link creation
//
// Shows a dashed line from the source connector handle to the
// current mouse position while the user drags a connector.
// ═══════════════════════════════════════════════════════════════

import type { Task } from "@/types";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";
import { ROW_HEIGHT } from "@/components/scheduling/grid/columns";
import type { ConnectorDragState } from "./InteractiveGanttRow";

const BAR_TOP_OFFSET = 5;
const BAR_HEIGHT = 22;

interface ConnectorDragLineProps {
  connectorDrag: ConnectorDragState;
  taskMap: Map<string, Task>;
  dateRange: GanttDateRange;
  pxPerDay: number;
  rowIndexMap: Map<string, number>;
  /** The Gantt body DOM element — needed to convert client coords to SVG coords */
  ganttBodyRef: React.RefObject<HTMLDivElement | null>;
}

export function ConnectorDragLine({
  connectorDrag,
  taskMap,
  dateRange,
  pxPerDay,
  rowIndexMap,
  ganttBodyRef,
}: ConnectorDragLineProps) {
  const task = taskMap.get(connectorDrag.sourceTaskUid);
  if (!task) return null;

  const rowIdx = rowIndexMap.get(task.task_uid);
  if (rowIdx === undefined) return null;

  // Source point: edge of the bar
  const startDate = task.start_at ? new Date(task.start_at) : null;
  const finishDate = task.finish_at ? new Date(task.finish_at) : null;
  if (!startDate && !finishDate) return null;

  const barLeft = dateToX(startDate ?? finishDate!, dateRange.refStart, pxPerDay);
  const barRight = finishDate
    ? dateToX(finishDate, dateRange.refStart, pxPerDay)
    : barLeft;

  const sourceX = connectorDrag.sourceEdge === "start" ? barLeft : barRight;
  const sourceY = rowIdx * ROW_HEIGHT + BAR_TOP_OFFSET + BAR_HEIGHT / 2;

  // Target point: mouse position converted to Gantt-relative coords
  const ganttEl = ganttBodyRef.current;
  if (!ganttEl) return null;

  const ganttRect = ganttEl.getBoundingClientRect();
  const targetX = connectorDrag.mouseX - ganttRect.left + ganttEl.scrollLeft;
  const targetY = connectorDrag.mouseY - ganttRect.top + ganttEl.scrollTop;

  return (
    // QUALITY IMPROVEMENT: render the rubber-band line with rounded caps,
    // a slightly thicker stroke, and shape-rendering="geometricPrecision"
    // so the dashed pattern reads crisply at any DPR. A subtle drop
    // shadow lifts it off the bars beneath without obscuring them.
    <line
      x1={sourceX}
      y1={sourceY}
      x2={targetX}
      y2={targetY}
      stroke="var(--color-primary, #185ABD)"
      strokeWidth={2.25}
      strokeDasharray="6 4"
      strokeLinecap="round"
      opacity={0.9}
      pointerEvents="none"
      shapeRendering="geometricPrecision"
      style={{ filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.18))" }}
    />
  );
}
