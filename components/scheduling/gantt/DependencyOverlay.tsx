"use client";

// ═══════════════════════════════════════════════════════════════
// DEPENDENCY OVERLAY — SVG layer for dependency lines
//
// Elbow-routed paths:
//   FS: finish of pred → start of succ
//   SS: start of pred → start of succ
//   FF: finish of pred → finish of succ
//   SF: start of pred → finish of succ
//
// Arrowheads at target. Driving deps in red, non-driving in gray.
// ═══════════════════════════════════════════════════════════════

import { useMemo } from "react";
import type { Task, Dependency } from "@/types";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";
import { ROW_HEIGHT } from "@/components/scheduling/grid/columns";
import type { ConnectorDragState } from "./InteractiveGanttRow";
import { ConnectorDragLine } from "./ConnectorDragLine";

const BAR_TOP_OFFSET = 5;
const BAR_HEIGHT = 22;
const STUB_PX = 12;
const ARROW_SIZE = 5;

interface DependencyOverlayProps {
  dependencies: Dependency[];
  tasks: Task[];
  taskMap: Map<string, Task>;
  dateRange: GanttDateRange;
  pxPerDay: number;
  /** Map of task_uid → rowIndex (visible flat row index) */
  rowIndexMap: Map<string, number>;
  totalHeight: number;
  totalWidth: number;
  /** Right-click handler for dependency lines */
  onContextMenu?: (dep: Dependency, x: number, y: number) => void;
  /** When false, all dependency lines render neutral. */
  showCriticalPath?: boolean;
  /** Active connector drag state (rubber-band line) */
  connectorDrag?: ConnectorDragState | null;
  /** Ref to Gantt body for coordinate conversion */
  ganttBodyRef?: React.RefObject<HTMLDivElement | null>;
  rowHeight?: number;
  barHeight?: number;
  barTopOffset?: number;
}

interface Point {
  x: number;
  y: number;
}

export function DependencyOverlay({
  dependencies,
  tasks,
  taskMap,
  dateRange,
  pxPerDay,
  rowIndexMap,
  totalHeight,
  totalWidth,
  onContextMenu,
  showCriticalPath = false,
  connectorDrag,
  ganttBodyRef,
  rowHeight = ROW_HEIGHT,
  barHeight = BAR_HEIGHT,
  barTopOffset = BAR_TOP_OFFSET,
}: DependencyOverlayProps) {
  const paths = useMemo(() => {
    const result: DepPathWithDep[] = [];
    for (const dep of dependencies) {
      const path = computeDepPath(
        dep,
        taskMap,
        dateRange,
        pxPerDay,
        rowIndexMap,
        rowHeight,
        barHeight,
        barTopOffset
      );
      // path is already guarded by the if — the null as never arm was unreachable.
      if (path) {
        result.push({ dep, ...path });
      }
    }
    return result;
  }, [dependencies, taskMap, dateRange, pxPerDay, rowIndexMap, rowHeight, barHeight, barTopOffset]);

  if (paths.length === 0 && !connectorDrag) return null;

  return (
    <svg
      className="absolute left-0 top-0"
      style={{ width: totalWidth, height: totalHeight, pointerEvents: "none" }}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <marker
          id="arrow-gray"
          markerWidth={ARROW_SIZE}
          markerHeight={ARROW_SIZE}
          refX={ARROW_SIZE}
          refY={ARROW_SIZE / 2}
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path
            d={`M 0 0 L ${ARROW_SIZE} ${ARROW_SIZE / 2} L 0 ${ARROW_SIZE} Z`}
            fill="var(--color-dependency, #718096)"
          />
        </marker>
        <marker
          id="arrow-red"
          markerWidth={ARROW_SIZE}
          markerHeight={ARROW_SIZE}
          refX={ARROW_SIZE}
          refY={ARROW_SIZE / 2}
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path
            d={`M 0 0 L ${ARROW_SIZE} ${ARROW_SIZE / 2} L 0 ${ARROW_SIZE} Z`}
            fill="var(--color-driving-dep, #e53e3e)"
          />
        </marker>
      </defs>

      {paths.map((p) => {
        const isHighlighted = showCriticalPath && p.isDriving;
        // Use the dependency's stable id as key — index-based keys cause
        // mis-matched animations when the dependency list is reordered.
        return (
        <g key={p.dep.id}>
          {/* Visible line */}
          <path
            d={p.pathData!}
            fill="none"
            stroke={isHighlighted ? "var(--color-driving-dep, #E53E3E)" : "var(--color-dependency, #718096)"}
            strokeWidth={isHighlighted ? 2 : 1.5}
            strokeLinejoin="round"
            markerEnd={`url(#arrow-${isHighlighted ? "red" : "gray"})`}
            opacity={isHighlighted ? 0.9 : 0.62}
          />
          <circle
            cx={p.from.x}
            cy={p.from.y}
            r={isHighlighted ? 2.4 : 1.8}
            fill={isHighlighted ? "var(--color-driving-dep, #E53E3E)" : "#94A3B8"}
            stroke="white"
            strokeWidth={1}
            opacity={isHighlighted ? 0.82 : 0.42}
          />
          <circle
            cx={p.to.x}
            cy={p.to.y}
            r={isHighlighted ? 2.4 : 1.8}
            fill={isHighlighted ? "var(--color-driving-dep, #E53E3E)" : "#94A3B8"}
            stroke="white"
            strokeWidth={1}
            opacity={isHighlighted ? 0.82 : 0.42}
          />
          {/* Invisible wide hit area for right-click */}
          {onContextMenu && (
            <path
              d={p.pathData!}
              fill="none"
              stroke="transparent"
              strokeWidth={12}
              style={{ pointerEvents: "stroke", cursor: "context-menu" }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onContextMenu(p.dep, e.clientX, e.clientY);
              }}
            />
          )}
        </g>
      );
      })}

      {/* Connector drag rubber-band line */}
      {connectorDrag && ganttBodyRef && (
        <ConnectorDragLine
          connectorDrag={connectorDrag}
          taskMap={taskMap}
          dateRange={dateRange}
          pxPerDay={pxPerDay}
          rowIndexMap={rowIndexMap}
          ganttBodyRef={ganttBodyRef}
        />
      )}
    </svg>
  );
}

// ── Path computation ──────────────────────────────────────────

interface DepPath {
  pathData: string;
  isDriving: boolean;
  from: Point;
  to: Point;
}

interface DepPathWithDep extends DepPath {
  dep: Dependency;
}

function computeDepPath(
  dep: Dependency,
  taskMap: Map<string, Task>,
  dateRange: GanttDateRange,
  pxPerDay: number,
  rowIndexMap: Map<string, number>,
  rowHeight: number,
  barHeight: number,
  barTopOffset: number
): DepPath | null {
  const pred = taskMap.get(dep.predecessor_task_uid);
  const succ = taskMap.get(dep.successor_task_uid);
  if (!pred || !succ) return null;

  const predIdx = rowIndexMap.get(pred.task_uid);
  const succIdx = rowIndexMap.get(succ.task_uid);
  if (predIdx === undefined || succIdx === undefined) return null;

  // Task positions
  const predStart = pred.start_at ? dateToX(new Date(pred.start_at), dateRange.refStart, pxPerDay) : 0;
  const predFinish = pred.finish_at ? dateToX(new Date(pred.finish_at), dateRange.refStart, pxPerDay) : predStart;
  const succStart = succ.start_at ? dateToX(new Date(succ.start_at), dateRange.refStart, pxPerDay) : 0;
  const succFinish = succ.finish_at ? dateToX(new Date(succ.finish_at), dateRange.refStart, pxPerDay) : succStart;

  const predCenterY = predIdx * rowHeight + barTopOffset + barHeight / 2;
  const succCenterY = succIdx * rowHeight + barTopOffset + barHeight / 2;

  let from: Point;
  let to: Point;
  let isStartTarget: boolean;

  switch (dep.link_type) {
    case "FS":
      from = { x: predFinish, y: predCenterY };
      to = { x: succStart, y: succCenterY };
      isStartTarget = true;
      break;
    case "SS":
      from = { x: predStart, y: predCenterY };
      to = { x: succStart, y: succCenterY };
      isStartTarget = true;
      break;
    case "FF":
      from = { x: predFinish, y: predCenterY };
      to = { x: succFinish, y: succCenterY };
      isStartTarget = false;
      break;
    case "SF":
      from = { x: predStart, y: predCenterY };
      to = { x: succFinish, y: succCenterY };
      isStartTarget = false;
      break;
    default:
      return null;
  }

  const pathData = buildElbowPath(
    from,
    to,
    dep.link_type,
    isStartTarget,
    rowHeight
  );

  return {
    pathData,
    isDriving: dep.is_driving,
    from,
    to,
  };
}

/**
 * Build an elbow-routed SVG path between two points.
 *
 * The routing depends on the link type:
 * - For FS/FF: exits right from source
 * - For SS/SF: exits left from source
 * - For FS/SS: enters left at target
 * - For FF/SF: enters right at target
 */
function buildElbowPath(
  from: Point,
  to: Point,
  linkType: string,
  isStartTarget: boolean,
  rowHeight: number
): string {
  const exitsRight = linkType === "FS" || linkType === "FF";
  const entersLeft = isStartTarget;

  const stubOut = exitsRight ? STUB_PX : -STUB_PX;
  const stubIn = entersLeft ? -STUB_PX : STUB_PX;

  const midX1 = from.x + stubOut;
  const midX2 = to.x + stubIn;

  // Simple case: source is to the left of target with enough room
  if ((exitsRight && midX1 < midX2) || (!exitsRight && midX1 > midX2)) {
    const midX = (midX1 + midX2) / 2;
    return `M ${from.x} ${from.y} L ${midX1} ${from.y} L ${midX1} ${to.y} L ${to.x} ${to.y}`;
  }

  // Complex case: need to route around (go above or below)
  const goDown = from.y <= to.y;
  const detourY = goDown
    ? Math.max(from.y, to.y) + rowHeight * 0.6
    : Math.min(from.y, to.y) - rowHeight * 0.6;

  return [
    `M ${from.x} ${from.y}`,
    `L ${midX1} ${from.y}`,
    `L ${midX1} ${detourY}`,
    `L ${midX2} ${detourY}`,
    `L ${midX2} ${to.y}`,
    `L ${to.x} ${to.y}`,
  ].join(" ");
}
