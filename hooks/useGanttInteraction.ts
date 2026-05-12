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
  selectedTaskUids?: string[];
  onCommitMove: (taskUid: string, newStartIso: string) => void;
  onCommitMoveMany?: (
    moves: { taskUid: string; newStartIso: string }[]
  ) => void;
  onCommitResize: (taskUid: string, patch: { start_at?: string; duration_minutes?: number }) => void;
  onCommitLink: (predUid: string, succUid: string, linkType: "FS" | "SS" | "FF" | "SF") => void;
}

export function useGanttInteraction({
  taskMap,
  dateRange,
  pxPerDay,
  hoursPerDay,
  selectedTaskUids = [],
  onCommitMove,
  onCommitMoveMany,
  onCommitResize,
  onCommitLink,
}: Options) {
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [connectorDrag, setConnectorDrag] = useState<ConnectorDragState | null>(null);
  const startXRef = useRef(0);
  const dragTaskRef = useRef<Task | null>(null);
  const dragTasksRef = useRef<Task[]>([]);
  const dragStateRef = useRef<DragState | null>(null);
  const connectorDragRef = useRef<ConnectorDragState | null>(null);
  const latestPointerRef = useRef<{ x: number; y: number } | null>(null);
  const frameRef = useRef<number | null>(null);

  const isConnectorDragging = Boolean(connectorDrag);

  const handleDragStart = useCallback(
    (
      taskUid: string,
      mode: DragMode,
      startX: number,
      includeWithSelection = false
    ) => {
      const task = taskMap.get(taskUid);
      if (!task || !task.start_at || !task.finish_at) return;
      const left = dateToX(new Date(task.start_at), dateRange.refStart, pxPerDay);
      const width = Math.max(
        pxPerDay * 0.5,
        dateToX(new Date(task.finish_at), dateRange.refStart, pxPerDay) - left
      );
      const selectedSet = new Set(selectedTaskUids);
      if (includeWithSelection) selectedSet.add(taskUid);
      const shouldMoveSelection =
        mode === "move" && selectedSet.size > 1 && selectedSet.has(taskUid);
      const selectedTasks = shouldMoveSelection
        ? Array.from(selectedSet)
            .map((uid) => taskMap.get(uid))
            .filter(
              (entry): entry is Task =>
                Boolean(
                  entry &&
                    entry.start_at &&
                    entry.finish_at &&
                    !entry.is_summary &&
                    !entry.is_milestone
                )
            )
        : [task];
      startXRef.current = startX;
      dragTaskRef.current = task;
      dragTasksRef.current = selectedTasks.length > 0 ? selectedTasks : [task];
      const nextState: DragState = {
        taskUid,
        taskUids: mode === "move"
          ? dragTasksRef.current.map((entry) => entry.task_uid)
          : [taskUid],
        mode,
        deltaX: 0,
        origLeft: left,
        origWidth: width,
      };
      dragStateRef.current = nextState;
      setDragState(nextState);
    },
    [dateRange.refStart, pxPerDay, selectedTaskUids, taskMap]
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
        if (dayDelta === 0) {
          dragStateRef.current = null;
          connectorDragRef.current = null;
          latestPointerRef.current = null;
          setDragState(null);
          setConnectorDrag(null);
          dragTaskRef.current = null;
          dragTasksRef.current = [];
          return;
        }

        if (activeDrag.mode === "move") {
          const moveTasks = dragTasksRef.current.length
            ? dragTasksRef.current
            : [task];
          const moves = moveTasks.map((entry) => ({
            taskUid: entry.task_uid,
            newStartIso: addDays(
              new Date(entry.start_at ?? new Date()),
              dayDelta
            ).toISOString(),
          }));
          if (moves.length > 1 && onCommitMoveMany) {
            onCommitMoveMany(moves);
          } else if (moves[0]) {
            onCommitMove(moves[0].taskUid, moves[0].newStartIso);
          }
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
      dragTasksRef.current = [];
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
  }, [hoursPerDay, onCommitMove, onCommitMoveMany, onCommitResize, pxPerDay]);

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
