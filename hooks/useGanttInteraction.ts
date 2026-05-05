"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays } from "date-fns";
import type { Task } from "@/types";
import type { DragMode, DragState, ConnectorDragState } from "@/components/scheduling/gantt/InteractiveGanttRow";
import { dateToX, type GanttDateRange } from "@/lib/gantt/timescale";

interface Options {
  taskMap: Map<string, Task>;
  dateRange: GanttDateRange;
  pxPerDay: number;
  hoursPerDay: number;
  onCommitMove: (taskUid: string, newStartIso: string) => void;
  onCommitResize: (taskUid: string, patch: { start_at?: string; duration_minutes?: number }) => void;
  onCommitLink: (predUid: string, succUid: string, linkType: "FS" | "SS" | "FF" | "SF") => void;
}

export function useGanttInteraction({
  taskMap,
  dateRange,
  pxPerDay,
  hoursPerDay,
  onCommitMove,
  onCommitResize,
  onCommitLink,
}: Options) {
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [connectorDrag, setConnectorDrag] = useState<ConnectorDragState | null>(null);
  const startXRef = useRef(0);
  const dragTaskRef = useRef<Task | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const connectorDragRef = useRef<ConnectorDragState | null>(null);
  const latestPointerRef = useRef<{ x: number; y: number } | null>(null);
  const frameRef = useRef<number | null>(null);

  const isConnectorDragging = Boolean(connectorDrag);

  const handleDragStart = useCallback(
    (taskUid: string, mode: DragMode, startX: number) => {
      const task = taskMap.get(taskUid);
      if (!task || !task.start_at || !task.finish_at) return;
      const left = dateToX(new Date(task.start_at), dateRange.refStart, pxPerDay);
      const width = Math.max(
        pxPerDay * 0.5,
        dateToX(new Date(task.finish_at), dateRange.refStart, pxPerDay) - left
      );
      startXRef.current = startX;
      dragTaskRef.current = task;
      const nextState: DragState = {
        taskUid,
        mode,
        deltaX: 0,
        origLeft: left,
        origWidth: width,
      };
      dragStateRef.current = nextState;
      setDragState(nextState);
    },
    [dateRange.refStart, pxPerDay, taskMap]
  );

  const handleConnectorDragStart = useCallback(
    (taskUid: string, edge: "start" | "finish", clientX: number, clientY: number) => {
      const nextState: ConnectorDragState = {
        sourceTaskUid: taskUid,
        sourceEdge: edge,
        mouseX: clientX,
        mouseY: clientY,
      };
      connectorDragRef.current = nextState;
      setConnectorDrag(nextState);
    },
    []
  );

  const handleConnectorDrop = useCallback(
    (targetTaskUid: string, targetEdge: "start" | "finish") => {
      if (!connectorDrag || connectorDrag.sourceTaskUid === targetTaskUid) {
        setConnectorDrag(null);
        return;
      }
      const linkType =
        connectorDrag.sourceEdge === "finish" && targetEdge === "start"
          ? "FS"
          : connectorDrag.sourceEdge === "start" && targetEdge === "start"
          ? "SS"
          : connectorDrag.sourceEdge === "finish" && targetEdge === "finish"
          ? "FF"
          : "SF";
      onCommitLink(connectorDrag.sourceTaskUid, targetTaskUid, linkType);
      connectorDragRef.current = null;
      setConnectorDrag(null);
    },
    [connectorDrag, onCommitLink]
  );

  useEffect(() => {
    const flushPointerFrame = () => {
      frameRef.current = null;
      const latestPointer = latestPointerRef.current;
      if (!latestPointer) return;

      const activeDrag = dragStateRef.current;
      if (activeDrag) {
        const nextDelta = latestPointer.x - startXRef.current;
        dragStateRef.current = {
          ...activeDrag,
          deltaX: nextDelta,
        };
        setDragState((current) =>
          current
            ? {
                ...current,
                deltaX: nextDelta,
              }
            : current
        );
      }

      const activeConnectorDrag = connectorDragRef.current;
      if (activeConnectorDrag) {
        connectorDragRef.current = {
          ...activeConnectorDrag,
          mouseX: latestPointer.x,
          mouseY: latestPointer.y,
        };
        setConnectorDrag((current) =>
          current
            ? {
                ...current,
                mouseX: latestPointer.x,
                mouseY: latestPointer.y,
              }
            : current
        );
      }
    };

    const requestPointerFlush = () => {
      if (frameRef.current !== null) return;
      frameRef.current = window.requestAnimationFrame(flushPointerFrame);
    };

    const handleMove = (event: MouseEvent) => {
      if (dragStateRef.current || connectorDragRef.current) {
        latestPointerRef.current = {
          x: event.clientX,
          y: event.clientY,
        };
        requestPointerFlush();
      }
    };

    const handleUp = () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }

      const activeDrag = dragStateRef.current;
      const latestPointer = latestPointerRef.current;
      if (activeDrag && dragTaskRef.current) {
        const task = dragTaskRef.current;
        const finalDeltaX =
          latestPointer !== null
            ? latestPointer.x - startXRef.current
            : activeDrag.deltaX;
        const dayDelta = Math.round(finalDeltaX / pxPerDay);
        const nextStart = addDays(new Date(task.start_at ?? new Date()), dayDelta);

        if (activeDrag.mode === "move") {
          onCommitMove(task.task_uid, nextStart.toISOString());
        } else if (activeDrag.mode === "resize-left") {
          const nextDuration = Math.max(hoursPerDay * 60 * 0.5, task.duration_minutes - dayDelta * hoursPerDay * 60);
          onCommitResize(task.task_uid, {
            start_at: nextStart.toISOString(),
            duration_minutes: Math.round(nextDuration),
          });
        } else if (activeDrag.mode === "resize-right") {
          const nextDuration = Math.max(hoursPerDay * 60 * 0.5, task.duration_minutes + dayDelta * hoursPerDay * 60);
          onCommitResize(task.task_uid, {
            duration_minutes: Math.round(nextDuration),
          });
        }
      }

      dragStateRef.current = null;
      connectorDragRef.current = null;
      latestPointerRef.current = null;
      setDragState(null);
      setConnectorDrag(null);
      dragTaskRef.current = null;
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [hoursPerDay, onCommitMove, onCommitResize, pxPerDay]);

  return useMemo(
    () => ({
      dragState,
      connectorDrag,
      isConnectorDragging,
      handleDragStart,
      handleConnectorDragStart,
      handleConnectorDrop,
    }),
    [
      connectorDrag,
      dragState,
      handleConnectorDragStart,
      handleConnectorDrop,
      handleDragStart,
      isConnectorDragging,
    ]
  );
}
