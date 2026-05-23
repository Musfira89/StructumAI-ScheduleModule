"use client";

// ═══════════════════════════════════════════════════════════════
// GANTT TIMESCALE HEADER — Two-tier date header
//
// Major row: months / quarters / years
// Minor row: days / weeks / months
// Scrolls horizontally in sync with the Gantt body.
// ═══════════════════════════════════════════════════════════════

import { useMemo } from "react";
import type { Calendar, TimescaleLevel, TimeWindow, WorkWeek } from "@/types";
import {
  ZOOM_CONFIGS,
  TIMESCALE_HEADER_HEIGHT,
  generateMajorTicks,
  generateMinorTicks,
  type GanttDateRange,
} from "@/lib/gantt/timescale";

// FEATURE: compute the working hours for a specific date from a calendar.
// Returns 0 for non-working days (so the stamp is suppressed); otherwise
// sums the minutes across every working window for that date. We do this
// locally so the header stays pure of any scheduling-engine import.
function workingHoursForDate(
  date: Date,
  calendar: Pick<Calendar, "workweek" | "holidays" | "exceptions" | "allow_weekend_work"> | null | undefined
): number {
  if (!calendar) return 0;
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

  // Exceptions override everything.
  const exception = calendar.exceptions?.find((e) => e.date === iso);
  if (exception) {
    if (!exception.is_working) return 0;
    return sumWindowsMinutes(exception.windows) / 60;
  }
  if (calendar.holidays?.some((h) => h.date === iso)) return 0;

  const dayKey = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][date.getDay()] as keyof WorkWeek;
  const windows = calendar.workweek?.[dayKey] ?? [];
  if (windows.length > 0) return sumWindowsMinutes(windows) / 60;

  // Legacy weekend fallback
  const dow = date.getDay();
  const hasExplicitWeekend =
    (calendar.workweek?.sat?.length ?? 0) > 0 ||
    (calendar.workweek?.sun?.length ?? 0) > 0;
  if ((dow === 0 || dow === 6) && calendar.allow_weekend_work && !hasExplicitWeekend) {
    return sumWindowsMinutes(calendar.workweek?.mon ?? []) / 60;
  }
  return 0;
}

function sumWindowsMinutes(windows: TimeWindow[]): number {
  return windows.reduce((acc, [start, end]) => {
    const [sh, sm] = start.split(":").map(Number);
    const [eh, em] = end.split(":").map(Number);
    return acc + (eh * 60 + em) - (sh * 60 + sm);
  }, 0);
}

interface GanttTimescaleHeaderProps {
  dateRange: GanttDateRange;
  zoom: TimescaleLevel;
  scrollLeft: number;
  viewportWidth: number;
  pxPerDayOverride?: number;
  compactDayLabels?: boolean;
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
  pxPerDayOverride,
  compactDayLabels = false,
  calendar,
}: GanttTimescaleHeaderProps) {
  const config = useMemo(
    () => ({
      ...ZOOM_CONFIGS[zoom],
      pxPerDay: pxPerDayOverride ?? ZOOM_CONFIGS[zoom].pxPerDay,
    }),
    [pxPerDayOverride, zoom]
  );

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
        borderBottom: "0",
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
        {visibleMinor.map((tick, i) => {
          const isDayTick = tick.label.includes("\n");
          const isSaturdayOrSunday =
            isDayTick && (tick.date.getDay() === 0 || tick.date.getDay() === 6);
          const denseStep =
            compactDayLabels && isDayTick && tick.width < 24
              ? Math.max(2, Math.ceil(24 / Math.max(tick.width, 1)))
              : 1;
          const showDenseLabel =
            denseStep === 1 || i % denseStep === 0 || isSaturdayOrSunday;
          const [dayName, dayNumber] = isDayTick
            ? tick.label.split("\n")
            : ["", tick.label];
          const showDayName =
            isDayTick && (!compactDayLabels || isSaturdayOrSunday);
          const visibleDayName = isSaturdayOrSunday
            ? dayName.toUpperCase()
            : dayName;
          // FEATURE: pre-compute the day's working hours for the stamp
          // overlay rendered below.
          const dayHours =
            isDayTick && !tick.isWeekend && tick.width >= 22
              ? workingHoursForDate(tick.date, calendar)
              : 0;
          const hoursLabel =
            dayHours > 0
              ? Number.isInteger(dayHours)
                ? `${dayHours}h`
                : `${dayHours.toFixed(1)}h`
              : null;

          return (
          <div
            key={`minor-${i}`}
            className="absolute flex flex-col items-center justify-start"
            style={{
              left: tick.x,
              width: tick.width,
              height: config.headerMinorHeight,
              position: "absolute",
              paddingTop: 3,
              paddingBottom: 3,
              background: tick.isWeekend
                ? "var(--color-nonworking)"
                : "var(--bg-grid)",
              borderRight: "1px solid var(--grid-border-subtle)",
            }}
            title={hoursLabel ? `${hoursLabel} working hours` : undefined}
          >
            {isDayTick ? (
              // Compact day-cell layout. Day name + day number stay
              // small (matching the original tight design) but the
              // taller 36px row now gives the work-hour pill its own
              // dedicated bottom band so nothing overlaps.
              <>
                {showDenseLabel && showDayName ? (
                  <span
                    style={{
                      fontSize: 8,
                      fontWeight: 600,
                      lineHeight: 1,
                      opacity: 0.7,
                      color: tick.isWeekend
                        ? "var(--text-disabled)"
                        : "var(--text-secondary)",
                    }}
                  >
                    {visibleDayName}
                  </span>
                ) : (
                  // Keep vertical rhythm even when day-name is hidden.
                  <span style={{ height: 8 }} aria-hidden />
                )}
                <span
                  style={{
                    fontSize: compactDayLabels && tick.width < 18 ? 8 : 10,
                    fontWeight: 500,
                    lineHeight: 1.1,
                    marginTop: 1,
                    color: tick.isWeekend
                      ? "var(--text-disabled)"
                      : "var(--text-secondary)",
                    opacity: showDenseLabel ? 1 : 0,
                  }}
                >
                  {dayNumber}
                </span>
                {/* Work-hour pill sits in its own bottom zone of the
                    cell. `marginTop: auto` pushes it to the bottom of
                    the flex column. */}
                {hoursLabel ? (
                  <span
                    aria-hidden
                    style={{
                      marginTop: "auto",
                      fontSize: 8,
                      fontWeight: 700,
                      letterSpacing: "0.02em",
                      padding: "1px 4px",
                      borderRadius: 3,
                      background: "rgba(45,189,182,0.14)",
                      color: "var(--brand-teal, #2DBDB6)",
                      border: "1px solid rgba(45,189,182,0.25)",
                      lineHeight: 1,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {hoursLabel}
                  </span>
                ) : null}
              </>
            ) : (
              <span
                className="truncate px-1"
                style={{
                  fontSize: 10,
                  fontWeight: 500,
                  lineHeight: 1.2,
                  marginTop: "auto",
                  marginBottom: "auto",
                  color: tick.isWeekend
                    ? "var(--text-disabled)"
                    : "var(--text-secondary)",
                }}
              >
                {tick.label}
              </span>
            )}
          </div>
        );
        })}
      </div>
    </div>
  );
}
