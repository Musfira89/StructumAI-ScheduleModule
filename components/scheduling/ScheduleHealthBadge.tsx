"use client";

/**
 * Schedule Health Badge — compact top-toolbar badge that summarises
 * the schedule's overall state in a single number and colour.
 *
 * Inputs are already computed by the engine (is_critical,
 * total_float_min, deadline, percent_complete, finish_at, start_at).
 * No new engine work needed.
 *
 * Score (0–100):
 *   start at 100, subtract for each kind of issue, floor at 0.
 *     - overdue task  (today past finish AND <100% done) : −8 each
 *     - negative-float task                              : −5 each
 *     - deadline at risk (within 5 working days)         : −3 each
 *     - critical-path task (informational, not penalty)  :  0
 *
 *   The exact weights aren't intended to be scientific — the goal
 *   is "a number that drops when the plan is in trouble" so the PM
 *   can spot a problem at a glance.
 *
 * Colour bands:
 *   ≥ 85 → green   ("Healthy")
 *   60–84 → amber  ("At risk")
 *   < 60  → red    ("In trouble")
 */

import { useMemo, useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  TrendingDown,
  X,
} from "lucide-react";
import type { Task } from "@/types";

interface Props {
  tasks: Task[];
}

interface HealthBreakdown {
  score: number;
  band: "healthy" | "risk" | "trouble";
  bandLabel: string;
  totalTasks: number;
  criticalCount: number;
  negativeFloatCount: number;
  overdueCount: number;
  deadlineRiskCount: number;
}

function computeHealth(tasks: Task[]): HealthBreakdown {
  const now = Date.now();
  const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;

  let criticalCount = 0;
  let negativeFloatCount = 0;
  let overdueCount = 0;
  let deadlineRiskCount = 0;

  for (const t of tasks) {
    if (t.is_summary) continue;
    if (t.is_critical) criticalCount++;
    if ((t.total_float_min ?? 0) < 0) negativeFloatCount++;
    if (
      t.finish_at &&
      new Date(t.finish_at).getTime() < now &&
      (t.percent_complete ?? 0) < 100
    ) {
      overdueCount++;
    }
    if (t.deadline) {
      const deadlineTs = new Date(t.deadline).getTime();
      const finishTs = t.finish_at ? new Date(t.finish_at).getTime() : null;
      if (finishTs && finishTs > deadlineTs - FIVE_DAYS_MS) {
        deadlineRiskCount++;
      }
    }
  }

  const rawScore =
    100 -
    overdueCount * 8 -
    negativeFloatCount * 5 -
    deadlineRiskCount * 3;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  const band: HealthBreakdown["band"] =
    score >= 85 ? "healthy" : score >= 60 ? "risk" : "trouble";
  const bandLabel =
    band === "healthy" ? "Healthy" : band === "risk" ? "At risk" : "In trouble";

  return {
    score,
    band,
    bandLabel,
    totalTasks: tasks.filter((t) => !t.is_summary).length,
    criticalCount,
    negativeFloatCount,
    overdueCount,
    deadlineRiskCount,
  };
}

const BAND_STYLES: Record<HealthBreakdown["band"], { bg: string; fg: string; border: string; ring: string }> = {
  healthy: {
    bg: "rgba(34, 197, 94, 0.12)",
    fg: "#22C55E",
    border: "rgba(34, 197, 94, 0.32)",
    ring: "rgba(34, 197, 94, 0.18)",
  },
  risk: {
    bg: "rgba(245, 158, 11, 0.12)",
    fg: "#F59E0B",
    border: "rgba(245, 158, 11, 0.32)",
    ring: "rgba(245, 158, 11, 0.18)",
  },
  trouble: {
    bg: "rgba(239, 68, 68, 0.12)",
    fg: "#EF4444",
    border: "rgba(239, 68, 68, 0.32)",
    ring: "rgba(239, 68, 68, 0.18)",
  },
};

export function ScheduleHealthBadge({ tasks }: Props) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const health = useMemo(() => computeHealth(tasks), [tasks]);
  const style = BAND_STYLES[health.band];

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  if (tasks.length === 0) return null;

  return (
    <div ref={anchorRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="scheduler-toolbar-btn scheduler-toolbar-btn-compact"
        title={`Schedule Health: ${health.score}% — ${health.bandLabel}. Click for breakdown.`}
        style={{
          background: style.bg,
          color: style.fg,
          borderColor: style.border,
          fontWeight: 600,
        }}
      >
        <Activity className="h-3.5 w-3.5" />
        <span>
          Health <strong style={{ marginLeft: 4 }}>{health.score}%</strong>
        </span>
      </button>

      {open && typeof document !== "undefined" && createPortal((() => {
        const rect = anchorRef.current?.getBoundingClientRect();
        const POP_W = 280;
        const topPos = (rect?.bottom ?? 0) + 6;
        const rightFromEdge = window.innerWidth - (rect?.right ?? 0);
        const safeRight = Math.max(8, rightFromEdge);
        return (
          <div
            ref={popoverRef}
            className="scheduler-popover"
            style={{
              position: "fixed",
              top: topPos,
              right: safeRight,
              width: POP_W,
              zIndex: 9999,
              padding: 14,
              boxShadow: `0 0 0 4px ${style.ring}, 0 12px 32px rgba(0,0,0,0.45)`,
              borderColor: style.border,
            }}
          >
            <div className="flex items-start justify-between mb-3">
              <div>
                <div
                  className="text-[10px] uppercase tracking-wide font-semibold"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  Schedule Health
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span
                    style={{
                      fontSize: 28,
                      fontWeight: 700,
                      color: style.fg,
                      lineHeight: 1,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {health.score}%
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: style.fg,
                    }}
                  >
                    {health.bandLabel}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--text-tertiary)",
                  cursor: "pointer",
                  padding: 2,
                }}
                aria-label="Close"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <HealthRow
                icon={<AlertTriangle className="h-3.5 w-3.5" />}
                label="Overdue tasks"
                count={health.overdueCount}
                penalty={-8}
                tone={health.overdueCount > 0 ? "bad" : "ok"}
                explain="finish date passed and not 100% complete"
              />
              <HealthRow
                icon={<TrendingDown className="h-3.5 w-3.5" />}
                label="Negative float"
                count={health.negativeFloatCount}
                penalty={-5}
                tone={health.negativeFloatCount > 0 ? "bad" : "ok"}
                explain="task will finish later than the chain allows"
              />
              <HealthRow
                icon={<Clock className="h-3.5 w-3.5" />}
                label="Deadline at risk"
                count={health.deadlineRiskCount}
                penalty={-3}
                tone={health.deadlineRiskCount > 0 ? "warn" : "ok"}
                explain="finish lands within 5 days of the deadline"
              />
              <HealthRow
                icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                label="On critical path"
                count={health.criticalCount}
                tone="info"
                explain={`of ${health.totalTasks} total leaf tasks`}
              />
            </div>

            <div
              className="mt-3 pt-3 text-[10.5px] leading-snug"
              style={{
                borderTop: "1px solid var(--border-subtle)",
                color: "var(--text-tertiary)",
              }}
            >
              Score starts at 100 and drops for each issue. Aim for{" "}
              <strong style={{ color: "#22C55E" }}>≥ 85%</strong>.
            </div>
          </div>
        );
      })(), document.body)}
    </div>
  );
}

function HealthRow({
  icon,
  label,
  count,
  penalty,
  tone,
  explain,
}: {
  icon: React.ReactNode;
  label: string;
  count: number;
  penalty?: number;
  tone: "ok" | "warn" | "bad" | "info";
  explain: string;
}) {
  const color =
    tone === "bad"
      ? "#EF4444"
      : tone === "warn"
      ? "#F59E0B"
      : tone === "info"
      ? "var(--brand-teal)"
      : "var(--text-tertiary)";
  return (
    <div className="flex items-start gap-2.5">
      <div style={{ color, marginTop: 1.5 }}>{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline justify-between gap-2">
          <span
            style={{
              fontSize: 12,
              fontWeight: 500,
              color: "var(--text-primary)",
            }}
          >
            {label}
          </span>
          <span
            style={{
              fontSize: 13,
              fontWeight: 700,
              color,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {count}
            {penalty && count > 0 ? (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 500,
                  color: "var(--text-tertiary)",
                  marginLeft: 4,
                }}
              >
                ({penalty * count} pts)
              </span>
            ) : null}
          </span>
        </div>
        <div
          style={{ fontSize: 10.5, color: "var(--text-tertiary)", marginTop: 1 }}
        >
          {explain}
        </div>
      </div>
    </div>
  );
}
