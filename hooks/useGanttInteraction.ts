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
      setDragState({
        taskUid,
        mode,
        deltaX: 0,
        origLeft: left,
        origWidth: width,
      });
    },
    [dateRange.refStart, pxPerDay, taskMap]
  );

  const handleConnectorDragStart = useCallback(
    (taskUid: string, edge: "start" | "finish", clientX: number, clientY: number) => {
      setConnectorDrag({
        sourceTaskUid: taskUid,
        sourceEdge: edge,
        mouseX: clientX,
        mouseY: clientY,
      });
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
      setConnectorDrag(null);
    },
    [connectorDrag, onCommitLink]
  );

  useEffect(() => {
    const handleMove = (event: MouseEvent) => {
      if (dragState) {
        setDragState((current) =>
          current
            ? {
                ...current,
                deltaX: event.clientX - startXRef.current,
              }
            : current
        );
      }
      if (connectorDrag) {
        setConnectorDrag((current) =>
          current
            ? {
                ...current,
                mouseX: event.clientX,
                mouseY: event.clientY,
              }
            : current
        );
      }
    };

    const handleUp = () => {
      if (dragState && dragTaskRef.current) {
        const task = dragTaskRef.current;
        const dayDelta = Math.round(dragState.deltaX / pxPerDay);
        const nextStart = addDays(new Date(task.start_at ?? new Date()), dayDelta);

        if (dragState.mode === "move") {
          onCommitMove(task.task_uid, nextStart.toISOString());
        } else if (dragState.mode === "resize-left") {
          const nextDuration = Math.max(hoursPerDay * 60 * 0.5, task.duration_minutes - dayDelta * hoursPerDay * 60);
          onCommitResize(task.task_uid, {
            start_at: nextStart.toISOString(),
            duration_minutes: Math.round(nextDuration),
          });
        } else if (dragState.mode === "resize-right") {
          const nextDuration = Math.max(hoursPerDay * 60 * 0.5, task.duration_minutes + dayDelta * hoursPerDay * 60);
          onCommitResize(task.task_uid, {
            duration_minutes: Math.round(nextDuration),
          });
        }
      }

      setDragState(null);
      dragTaskRef.current = null;
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [connectorDrag, dragState, hoursPerDay, onCommitMove, onCommitResize, pxPerDay]);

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
