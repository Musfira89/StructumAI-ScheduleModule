"use client";

// ═══════════════════════════════════════════════════════════════
// GANTT TIMESCALE HEADER — Two-tier date header
//
// Major row: months / quarters / years
// Minor row: days / weeks / months
// Scrolls horizontally in sync with the Gantt body.
// ═══════════════════════════════════════════════════════════════

import { useMemo } from "react";
import type { Calendar, TimescaleLevel } from "@/types";
import {
  ZOOM_CONFIGS,
  TIMESCALE_HEADER_HEIGHT,
  generateMajorTicks,
  generateMinorTicks,
  type GanttDateRange,
} from "@/lib/gantt/timescale";

interface GanttTimescaleHeaderProps {
  dateRange: GanttDateRange;
  zoom: TimescaleLevel;
  scrollLeft: number;
  viewportWidth: number;
  /** Optional — when supplied, the day header shades non-working days
   *  based on the calendar's workweek (so toggling Sat/Sun in the
   *  calendar reconfigures which header columns show as weekend). */
  calendar?: Pick<Calendar, "workweek" | "holidays" | "exceptions" | "allow_weekend_work"> | null;
}

export function GanttTimescaleHeader({
  dateRange,
  zoom,
  scrollLeft,
  viewportWidth,
  calendar,
}: GanttTimescaleHeaderProps) {
  const config = ZOOM_CONFIGS[zoom];

  const majorTicks = useMemo(
    () => generateMajorTicks(dateRange, config),
    [dateRange, config]
  );

  // The minor row depends on the calendar workweek for day-level zooms.
  // We hash the relevant calendar shape so memoization invalidates as
  // soon as Sat/Sun is toggled or holidays change.
  const calendarKey = useMemo(() => {
    if (!calendar) return "";
    return JSON.stringify({
      ww: calendar.workweek,
      hol: calendar.holidays?.map((h) => h.date) ?? [],
      exc: calendar.exceptions?.map((e) => `${e.date}:${e.is_working}`) ?? [],
      awe: calendar.allow_weekend_work,
    });
  }, [calendar]);

  const minorTicks = useMemo(
    () => generateMinorTicks(dateRange, config, calendar ?? null),
    // calendarKey participates so this recomputes when toggling Sat/Sun
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dateRange, config, calendarKey]
  );

  const buffer = 200;
  const visLeft = scrollLeft - buffer;
  const visRight = scrollLeft + viewportWidth + buffer;

  const visibleMajor = majorTicks.filter(
    (t) => t.x + t.width > visLeft && t.x < visRight
  );
  const visibleMinor = minorTicks.filter(
    (t) => t.x + t.width > visLeft && t.x < visRight
  );

  return (
    <div
      className="relative select-none"
      style={{
        height: TIMESCALE_HEADER_HEIGHT,
        width: dateRange.totalWidth,
        minWidth: "100%",
        background: "var(--bg-grid-header)",
        borderBottom: "1px solid var(--grid-header-border)",
      }}
    >
      {/* Major row — month / quarter / year labels */}
      <div
        className="absolute left-0 top-0 flex"
        style={{ height: config.headerMajorHeight, width: dateRange.totalWidth }}
      >
        {visibleMajor.map((tick, i) => (
          <div
            key={`major-${i}`}
            className="absolute top-0 flex items-center px-2"
            style={{
              left: tick.x,
              width: tick.width,
              height: config.headerMajorHeight,
              background: "var(--bg-grid-header)",
              borderRight: "1px solid var(--grid-header-border)",
            }}
          >
            <span
              className="truncate"
              style={{
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: "0.02em",
                color: "var(--text-primary)",
              }}
            >
              {tick.label}
            </span>
          </div>
        ))}
      </div>

      {/* Minor row — day / week / month ticks */}
      <div
        className="absolute left-0 flex"
        style={{
          top: config.headerMajorHeight,
          height: config.headerMinorHeight,
          width: dateRange.totalWidth,
        }}
      >
        {visibleMinor.map((tick, i) => (
          <div
            key={`minor-${i}`}
            className="absolute flex items-center justify-center"
            style={{
              left: tick.x,
              width: tick.width,
              height: config.headerMinorHeight,
              background: tick.isWeekend
                ? "var(--color-nonworking)"
                : "var(--bg-grid)",
              borderRight: "1px solid var(--grid-border-subtle)",
            }}
          >
            {tick.label.includes("\n") ? (
              <span
                className="flex flex-col items-center leading-none"
                style={{
                  color: tick.isWeekend
                    ? "var(--text-disabled)"
                    : "var(--text-secondary)",
                }}
              >
                <span style={{ fontSize: 8, fontWeight: 600, opacity: 0.7 }}>
                  {tick.label.split("\n")[0]}
                </span>
                <span style={{ fontSize: 10, fontWeight: 500 }}>
                  {tick.label.split("\n")[1]}
                </span>
              </span>
            ) : (
              <span
                className="truncate px-0.5"
                style={{
                  fontSize: 10,
                  fontWeight: 500,
                  color: tick.isWeekend
                    ? "var(--text-disabled)"
                    : "var(--text-secondary)",
                }}
              >
                {tick.label}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}