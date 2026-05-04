// ═══════════════════════════════════════════════════════════════
// PREDECESSOR PARSER
// Parses strings like "12FS+3d", "18SS", "22FF-2d", "35SF+4h"
// and comma-separated multiples: "12FS+3d,18SS,22FF-2d"
//
// This is a PURE function — no DB access, no side effects.
// Can run in Web Worker or Node.js backend identically.
// ═══════════════════════════════════════════════════════════════

import type { ParsedPredecessor, LinkType, LagUnit } from "@/types";

const LINK_TYPES: LinkType[] = ["FS", "SS", "FF", "SF"];
const LAG_UNITS: LagUnit[] = ["m", "h", "d", "w"];

/**
 * Parse a predecessor string into structured data.
 *
 * Supported formats:
 *   "12"         → { display_id: 12, link_type: "FS", lag_value: 0, lag_unit: "d" }
 *   "12FS"       → { display_id: 12, link_type: "FS", lag_value: 0, lag_unit: "d" }
 *   "12FS+3d"    → { display_id: 12, link_type: "FS", lag_value: 3, lag_unit: "d" }
 *   "22FF-2d"    → { display_id: 22, link_type: "FF", lag_value: -2, lag_unit: "d" }
 *   "35SF+4h"    → { display_id: 35, link_type: "SF", lag_value: 4, lag_unit: "h" }
 *   "12FS,18SS"  → [two entries]
 *   "12FS+3d,18SS,22FF-2d" → [three entries]
 */
export function parsePredecessorString(input: string): {
  predecessors: ParsedPredecessor[];
  errors: string[];
} {
  const predecessors: ParsedPredecessor[] = [];
  const errors: string[] = [];

  // Empty input means "no predecessors" — not an error. Callers should
  // not need to guard against an empty string before calling this function.
  if (!input || !input.trim()) {
    return { predecessors, errors: [] };
  }

  const parts = input.split(",").map((s) => s.trim());

  for (const part of parts) {
    if (!part) continue;

    const result = parseSinglePredecessor(part);
    if (result.error) {
      errors.push(result.error);
    } else {
      predecessors.push(result.parsed!);
    }
  }

  return { predecessors, errors };
}

// ── Pattern: (number)(FS|SS|FF|SF)?(+|-)(number)(m|h|d|w)? ───

const PRED_REGEX = /^(\d+)\s*(FS|SS|FF|SF)?\s*([+-]\s*\d+(?:\.\d+)?\s*[mhdw]?)?\s*$/i;

function parseSinglePredecessor(raw: string): {
  parsed: ParsedPredecessor | null;
  error: string | null;
} {
  const match = raw.match(PRED_REGEX);
  if (!match) {
    return {
      parsed: null,
      error: `Invalid predecessor format: "${raw}". Expected format like 12, 12FS, 12FS+3d`,
    };
  }

  const display_id = parseInt(match[1], 10);
  if (display_id <= 0) {
    return { parsed: null, error: `Invalid task ID: ${display_id}. Must be positive.` };
  }

  // Link type — default to FS if omitted
  const link_type: LinkType = match[2]
    ? (match[2].toUpperCase() as LinkType)
    : "FS";

  if (!LINK_TYPES.includes(link_type)) {
    return { parsed: null, error: `Invalid link type: "${match[2]}"` };
  }

  // Lag — parse "+3d" or "-2h" or "+5" (default unit = d)
  let lag_value = 0;
  let lag_unit: LagUnit = "d";

  if (match[3]) {
    const lagStr = match[3].replace(/\s/g, "");
    const lagMatch = lagStr.match(/^([+-]?\d+(?:\.\d+)?)([mhdw])?$/i);
    if (!lagMatch) {
      return { parsed: null, error: `Invalid lag format: "${match[3]}"` };
    }
    lag_value = parseFloat(lagMatch[1]);
    if (lagMatch[2]) {
      const unit = lagMatch[2].toLowerCase() as LagUnit;
      if (!LAG_UNITS.includes(unit)) {
        return { parsed: null, error: `Invalid lag unit: "${lagMatch[2]}". Use m, h, d, or w.` };
      }
      lag_unit = unit;
    }
  }

  return {
    parsed: { display_id, link_type, lag_value, lag_unit },
    error: null,
  };
}

/**
 * Convert parsed predecessors back to a display string.
 * Useful for showing the canonical form in the grid cell.
 */
export function formatPredecessorString(preds: ParsedPredecessor[]): string {
  return preds
    .map((p) => {
      let s = `${p.display_id}${p.link_type}`;
      if (p.lag_value !== 0) {
        const sign = p.lag_value > 0 ? "+" : "";
        s += `${sign}${p.lag_value}${p.lag_unit === "d" ? "" : p.lag_unit}`;
      }
      return s;
    })
    .join(",");
}
