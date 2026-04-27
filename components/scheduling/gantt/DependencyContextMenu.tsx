"use client";

// ═══════════════════════════════════════════════════════════════
// DEPENDENCY CONTEXT MENU — Right-click on dependency line
//
// Shows options to change type (FS/SS/FF/SF), edit lag, or delete.
// Positioned at the mouse click point, dismisses on outside click.
// ═══════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dependency, LinkType, LagUnit } from "@/types";

interface DependencyContextMenuProps {
  dependency: Dependency;
  x: number;
  y: number;
  predName: string;
  succName: string;
  onChangeType: (depId: string, linkType: LinkType) => void;
  onChangeLag: (depId: string, lagValue: number, lagUnit: LagUnit) => void;
  onDelete: (depId: string) => void;
  onClose: () => void;
}

const LINK_TYPES: { value: LinkType; label: string }[] = [
  { value: "FS", label: "Finish-to-Start" },
  { value: "SS", label: "Start-to-Start" },
  { value: "FF", label: "Finish-to-Finish" },
  { value: "SF", label: "Start-to-Finish" },
];

export function DependencyContextMenu({
  dependency,
  x,
  y,
  predName,
  succName,
  onChangeType,
  onChangeLag,
  onDelete,
  onClose,
}: DependencyContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [editingLag, setEditingLag] = useState(false);
  const [lagInput, setLagInput] = useState(
    `${dependency.lag_value}${dependency.lag_unit}`
  );

  // Close on outside click or Escape
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const handleLagSubmit = useCallback(() => {
    // Parse lag like "2d", "-1h", "0d"
    const match = lagInput.trim().match(/^(-?\d+(?:\.\d+)?)\s*(m|h|d|w)?$/i);
    if (!match) return;
    const value = parseFloat(match[1]);
    const unit = (match[2]?.toLowerCase() || "d") as LagUnit;
    onChangeLag(dependency.id, value, unit);
    setEditingLag(false);
  }, [lagInput, dependency.id, onChangeLag]);

  // Position: keep menu on screen — flip up / left if it would overflow.
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    let left = x;
    let top = y;
    if (top + rect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - rect.height - margin);
    }
    if (left + rect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - rect.width - margin);
    }
    setPos({ left, top });
  }, [x, y]);

  const style: React.CSSProperties = {
    position: "fixed",
    left: pos.left,
    top: pos.top,
    zIndex: 9999,
  };

  return (
    <div ref={menuRef} style={style}>
      <div className="w-56 rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="border-b border-slate-100 px-3 py-2">
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">
            Dependency
          </div>
          <div className="mt-0.5 text-[12px] text-slate-700 truncate">
            {predName} &rarr; {succName}
          </div>
        </div>

        {/* Link type options */}
        <div className="border-b border-slate-100 py-1">
          {LINK_TYPES.map((lt) => (
            <button
              key={lt.value}
              onClick={() => {
                onChangeType(dependency.id, lt.value);
                onClose();
              }}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-[12px] transition-colors hover:bg-slate-50 ${
                dependency.link_type === lt.value
                  ? "font-semibold text-teal-700 bg-teal-50/50"
                  : "text-slate-600"
              }`}
            >
              <span className="w-6 font-mono text-[11px] text-slate-400">
                {lt.value}
              </span>
              {lt.label}
              {dependency.link_type === lt.value && (
                <span className="ml-auto text-teal-500">&#10003;</span>
              )}
            </button>
          ))}
        </div>

        {/* Lag editor */}
        <div className="border-b border-slate-100 px-3 py-2">
          {editingLag ? (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Lag:</span>
              <input
                type="text"
                value={lagInput}
                onChange={(e) => setLagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleLagSubmit();
                  if (e.key === "Escape") setEditingLag(false);
                }}
                autoFocus
                className="w-16 rounded border border-slate-300 px-1.5 py-0.5 text-[12px] text-slate-700 outline-none focus:border-teal-400 focus:ring-1 focus:ring-teal-200"
              />
              <button
                onClick={handleLagSubmit}
                className="rounded bg-teal-500 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-teal-600"
              >
                OK
              </button>
            </div>
          ) : (
            <button
              onClick={() => setEditingLag(true)}
              className="flex w-full items-center gap-2 text-[12px] text-slate-600 hover:text-slate-800"
            >
              <span className="text-slate-400">Lag:</span>
              <span className="font-mono">
                {dependency.lag_value}{dependency.lag_unit}
              </span>
              <span className="ml-auto text-[10px] text-slate-400">Edit</span>
            </button>
          )}
        </div>

        {/* Delete */}
        <div className="py-1">
          <button
            onClick={() => {
              onDelete(dependency.id);
              onClose();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-[12px] text-red-600 transition-colors hover:bg-red-50"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0">
              <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
            Delete dependency
          </button>
        </div>
      </div>
    </div>
  );
}
