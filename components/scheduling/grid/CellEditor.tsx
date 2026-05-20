"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorType } from "./columns";
import { parseDuration, parseGridDate } from "@/lib/grid-helpers";
import { parsePredecessorString } from "@/lib/scheduling";

interface CellEditorProps {
  initialValue: string;
  editor: EditorType;
  onCommit: (rawValue: string) => void;
  onCancel: () => void;
  align?: "left" | "right" | "center";
  hoursPerDay?: number;
  /**
   * Excel-style type-to-edit: when the editor opens because the user
   * pressed a printable key on a selected cell, `seedKey` carries that
   * character. The editor starts with ONLY that character (existing
   * content is discarded) and places the cursor at the end so the next
   * keystroke appends instead of replacing.
   */
  seedKey?: string | null;
}

export function CellEditor({
  initialValue,
  editor,
  onCommit,
  onCancel,
  align = "left",
  hoursPerDay = 8,
  seedKey = null,
}: CellEditorProps) {
  const [value, setValue] = useState(seedKey ?? initialValue);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (seedKey) {
      // Cursor at end so the user keeps typing after the seed char.
      const end = input.value.length;
      input.setSelectionRange(end, end);
    } else {
      input.select();
    }
  }, [seedKey]);

  const validate = (v: string): string | null => {
    const trimmed = v.trim();
    if (!trimmed) return null;

    switch (editor) {
      case "duration": {
        const { error } = parseDuration(trimmed, hoursPerDay);
        return error;
      }
      case "date": {
        const { error } = parseGridDate(trimmed);
        return error;
      }
      case "predecessors": {
        const { errors } = parsePredecessorString(trimmed);
        return errors.length > 0 ? errors.join("; ") : null;
      }
      case "percent": {
        const n = Number(trimmed.replace("%", ""));
        if (isNaN(n)) return "Must be a number";
        if (n < 0 || n > 100) return "Must be between 0 and 100";
        return null;
      }
      case "number": {
        if (isNaN(Number(trimmed))) return "Must be a number";
        return null;
      }
      case "boolean": {
        if (!["yes", "no", "true", "false", "1", "0"].includes(trimmed.toLowerCase())) {
          return "Use Yes or No";
        }
        return null;
      }
      default:
        return null;
    }
  };

  const handleChange = (v: string) => {
    setValue(v);
    setError(validate(v));
  };

  const handleCommit = useCallback(() => {
    if (committedRef.current) return;
    const validationError = validate(value);
    if (validationError) {
      setError(validationError);
      return;
    }
    committedRef.current = true;
    onCommit(value);
  }, [value, onCommit]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      handleCommit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="relative h-full w-full">
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleCommit}
        style={{
          height: "100%",
          width: "100%",
          background: "var(--bg-input)",
          color: "var(--text-bright)",
          fontSize: 13,
          paddingLeft: 8,
          paddingRight: 8,
          textAlign: align,
          outline: "none",
          border: "none",
          boxShadow: error
            ? "inset 0 0 0 2px var(--color-critical)"
            : "inset 0 0 0 2px var(--brand-teal)",
        }}
        data-editing="true"
      />
      {error && (
        <div
          role="alert"
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            zIndex: 50,
            marginTop: 4,
            whiteSpace: "nowrap",
            borderRadius: 6,
            background: "#7F1D1D",
            border: "1px solid var(--color-critical)",
            color: "#FCA5A5",
            fontSize: 11,
            fontWeight: 500,
            padding: "4px 8px",
            boxShadow: "0 4px 12px rgba(0,0,0,0.40)",
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}