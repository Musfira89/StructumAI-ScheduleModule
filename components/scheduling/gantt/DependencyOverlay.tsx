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
// Routing geometry — corrected per client feedback so lines do NOT
// cut through the successor or any other bar.
//
//   STUB_OUT — horizontal segment immediately after the source. The
//   vertical drop happens at predFinish + STUB_OUT, which keeps the
//   line out of the source's own bar and out of the way of any other
//   bar in pred's row.
//
//   STUB_IN — entry segment into the target. The line approaches the
//   target's edge but stops short by ARROW_TIP_GAP pixels so the
//   arrowhead floats just outside the bar.
//
//   ARROW_TIP_GAP — extra breathing space between the arrow's tip and
//   the target bar's edge. Without this gap the arrow visually sat
//   ON the bar (or appeared to enter it), which the client called out
//   as "arrows going inside the bar".
const STUB_OUT = 10;
const STUB_IN = 8;
const ARROW_TIP_GAP = 3;
// Refined arrowhead. 6x5 reads cleanly without dominating the line.
const ARROW_SIZE = 6;
const ARROW_HEIGHT = 5;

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
      // QUALITY IMPROVEMENT: opt the whole overlay into geometric-precision
      // rendering. This disables the default "optimizeSpeed" / pixel-
      // snapping heuristic that some browsers apply to long thin SVG
      // strokes, removing the staircase/jitter look on the elbow paths.
      shapeRendering="geometricPrecision"
    >
      <defs>
        <marker
          id="arrow-gray"
          markerWidth={ARROW_SIZE}
          markerHeight={ARROW_HEIGHT}
          refX={ARROW_SIZE}
          refY={ARROW_HEIGHT / 2}
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          {/* QUALITY IMPROVEMENT: switched from strokeWidth-relative
              units to userSpaceOnUse so the arrow size stays constant
              regardless of the stroke width, and pointed the tip with
              a sharper triangle. */}
          <path
            d={`M 0 0 L ${ARROW_SIZE} ${ARROW_HEIGHT / 2} L 0 ${ARROW_HEIGHT} Z`}
            fill="var(--color-dependency, #718096)"
          />
        </marker>
        <marker
          id="arrow-red"
          markerWidth={ARROW_SIZE}
          markerHeight={ARROW_HEIGHT}
          refX={ARROW_SIZE}
          refY={ARROW_HEIGHT / 2}
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path
            d={`M 0 0 L ${ARROW_SIZE} ${ARROW_HEIGHT / 2} L 0 ${ARROW_HEIGHT} Z`}
            fill="var(--color-driving-dep, #e53e3e)"
          />
        </marker>
      </defs>

      {paths.map((p) => {
        const isHighlighted = showCriticalPath && p.isDriving;
        const strokeColor = isHighlighted
          ? "var(--color-driving-dep, #E53E3E)"
          : "var(--color-dependency, #6B7280)";
        // Use the dependency's stable id as key — index-based keys cause
        // mis-matched animations when the dependency list is reordered.
        return (
        <g key={p.dep.id}>
          {/* Visible connector line — slim crisp stroke, rounded
              elbows so right-angle joints don't pixel-staircase. */}
          <path
            d={p.pathData!}
            fill="none"
            stroke={strokeColor}
            strokeWidth={isHighlighted ? 1.75 : 1.25}
            strokeLinejoin="round"
            strokeLinecap="round"
            markerEnd={`url(#arrow-${isHighlighted ? "red" : "gray"})`}
            opacity={isHighlighted ? 1 : 0.9}
            vectorEffect="non-scaling-stroke"
          />
          {/* Source endpoint dot — pulled OFF the bar's edge by a few
              pixels (in the same direction the line exits) so it sits
              cleanly in the empty space immediately outside the source
              bar instead of overlapping the bar fill. The original
              centred-on-edge placement showed up in the PDF report as
              little red marks "cutting" the bar. */}
          <circle
            cx={p.from.x + p.exitDx}
            cy={p.from.y}
            r={isHighlighted ? 2 : 1.6}
            fill={strokeColor}
            stroke="var(--bg-grid, #FFFFFF)"
            strokeWidth={0.75}
            opacity={isHighlighted ? 1 : 0.85}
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
  /** Horizontal offset (positive = right, negative = left) to nudge
   *  the source endpoint dot OFF the source bar's edge so it sits in
   *  empty space. Driven by which side of the source the line exits. */
  exitDx: number;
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
  // Direction the line exits the source bar: +1 = exits right (FS/FF),
  // -1 = exits left (SS/SF). Used to offset the source endpoint dot
  // outside the bar.
  let exitDirection: 1 | -1;

  switch (dep.link_type) {
    case "FS":
      from = { x: predFinish, y: predCenterY };
      to = { x: succStart, y: succCenterY };
      isStartTarget = true;
      exitDirection = 1;
      break;
    case "SS":
      from = { x: predStart, y: predCenterY };
      to = { x: succStart, y: succCenterY };
      isStartTarget = true;
      exitDirection = -1;
      break;
    case "FF":
      from = { x: predFinish, y: predCenterY };
      to = { x: succFinish, y: succCenterY };
      isStartTarget = false;
      exitDirection = 1;
      break;
    case "SF":
      from = { x: predStart, y: predCenterY };
      to = { x: succFinish, y: succCenterY };
      isStartTarget = false;
      exitDirection = -1;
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
    // Nudge the source dot ~2 px in the exit direction so it sits just
    // OFF the source bar (not on top of its edge).
    exitDx: exitDirection * 2,
  };
}

/**
 * Build an elbow-routed SVG path between two points.
 *
 * Routing strategy (corrected per client feedback — the line must NOT
 * cut through the successor or any other bar):
 *
 *   SIMPLE case (source exits forward of target's entry side):
 *     • short stub out of source        →  (predFinish + STUB_OUT, predY)
 *     • vertical drop at that same X    →  immediately after source
 *     • horizontal along successor's Y  →  ends short of target by STUB_IN
 *     • short horizontal entry into target
 *
 *     Dropping right after the source guarantees the vertical segment
 *     sits in the source's row gap (which is empty after the source's
 *     finish edge) instead of crossing intermediate bars further to
 *     the right. The horizontal segment then runs along the
 *     successor's row at its Y center, so it can only ever cross the
 *     successor's own row — and it stops STUB_IN pixels short of the
 *     target's edge, where the arrowhead takes over.
 *
 *   OVERLAP / BACKWARD case (source extends past target's entry):
 *     • short stub out of source
 *     • vertical detour above/below the row band
 *     • horizontal segment along the detour
 *     • vertical re-entry at the target's near side
 *     • short horizontal entry into the target
 *
 * Variables:
 *   exitsRight — true for FS/FF (line exits the right edge of source)
 *   entersLeft — true for FS/SS (line enters the left edge of target)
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

  const exitDir = exitsRight ? 1 : -1;
  const entryDir = entersLeft ? -1 : 1;

  // Vertical drop happens at this X — right after the source's edge.
  const dropX = from.x + exitDir * STUB_OUT;
  // The horizontal entry into the target starts here — short of the
  // target's edge by STUB_IN, so the arrowhead has a clear approach.
  const entryX = to.x + entryDir * STUB_IN;
  // FINAL endpoint — pulled back from the bar's actual edge by
  // ARROW_TIP_GAP so the arrowhead sits clearly OUTSIDE the bar
  // (was overlapping the bar interior per client feedback).
  const arrowTipX = to.x + (entersLeft ? -ARROW_TIP_GAP : ARROW_TIP_GAP);

  // SIMPLE case — drop is on the correct side of the entry stub.
  const simpleForward =
    (exitsRight && dropX <= entryX) ||
    (!exitsRight && dropX >= entryX);

  if (simpleForward) {
    return [
      `M ${from.x} ${from.y}`,
      `L ${dropX} ${from.y}`,       // short stub out of source
      `L ${dropX} ${to.y}`,         // vertical drop just after source
      `L ${arrowTipX} ${to.y}`,     // horizontal toward target, ending before its edge
    ].join(" ");
  }

  // TIGHT-GAP case — source and target are close together in the
  // forward direction but the stubs overlap. Drop at the midpoint
  // between source-exit and target-edge so the line stays visibly
  // short rather than detouring above/below.
  const tightForward =
    (exitsRight && from.x < to.x) || (!exitsRight && from.x > to.x);
  if (tightForward) {
    const midX = (from.x + to.x) / 2;
    return [
      `M ${from.x} ${from.y}`,
      `L ${midX} ${from.y}`,
      `L ${midX} ${to.y}`,
      `L ${arrowTipX} ${to.y}`,
    ].join(" ");
  }

  // OVERLAP / BACKWARD case — route via a detour band above or below
  // the rows so the line doesn't pass through the source bar.
  const goDown = from.y <= to.y;
  const detourY = goDown
    ? Math.max(from.y, to.y) + rowHeight * 0.5
    : Math.min(from.y, to.y) - rowHeight * 0.5;

  return [
    `M ${from.x} ${from.y}`,
    `L ${dropX} ${from.y}`,
    `L ${dropX} ${detourY}`,
    `L ${entryX} ${detourY}`,
    `L ${entryX} ${to.y}`,
    `L ${arrowTipX} ${to.y}`,
  ].join(" ");
}
