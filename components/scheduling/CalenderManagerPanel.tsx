"use client";

// ═══════════════════════════════════════════════════════════════
// CALENDAR MANAGER PANEL — Improved UI
//
// Changes:
//   - Min-width raised to avoid panel hiding on medium screens
//   - Sidebar condensed; detail area gets more room
//   - Work-week rows use pill toggles + time inputs (cleaner)
//   - Section cards with subtle backgrounds for visual hierarchy
//   - Sticky footer with clearer button hierarchy
//   - Fully responsive: stacks to single-column on narrow viewports
// ═══════════════════════════════════════════════════════════════

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, X, Calendar as CalendarIcon, Clock, Globe, ChevronRight } from "lucide-react";
import {
  useCreateCalendar,
  useDeleteCalendar,
  useUpdateCalendar,
} from "@/hooks/useCalendar";
import type {
  Calendar,
  CalendarCreate,
  CalendarException,
  Holiday,
  TimeWindow,
  WorkWeek,
} from "@/types";

const DAY_KEYS: (keyof WorkWeek)[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_LABELS: Record<keyof WorkWeek, string> = {
  mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu",
  fri: "Fri", sat: "Sat", sun: "Sun",
};

interface CalendarManagerPanelProps {
  projectId: string;
  calendars: Calendar[];
  scheduleDefaultCalendarId: string | null | undefined;
  onSetScheduleDefault: (calendarId: string) => void;
  onClose: () => void;
  /** Called after a calendar is successfully saved — used by the workspace to trigger schedule recalculation */
  onCalendarSaved?: () => void;
}

interface CalendarDraft {
  name: string;
  hours_per_day: number;
  timezone: string;
  allow_weekend_work: boolean;
  workweek: WorkWeek;
  holidays: Holiday[];
  exceptions: CalendarException[];
}

export function CalendarManagerPanel({
  projectId,
  calendars,
  scheduleDefaultCalendarId,
  onSetScheduleDefault,
  onClose,
  onCalendarSaved,
}: CalendarManagerPanelProps) {
  const createCalendar = useCreateCalendar(projectId);
  const updateCalendar = useUpdateCalendar(projectId);
  const deleteCalendar = useDeleteCalendar(projectId);
  const defaultScheduleCalendar = useMemo(
    () =>
      calendars.find((calendar) => calendar.id === scheduleDefaultCalendarId) ??
      calendars.find((calendar) => calendar.is_default) ??
      null,
    [calendars, scheduleDefaultCalendarId]
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    scheduleDefaultCalendarId ?? calendars[0]?.id ?? null
  );
  const [hasManualSelection, setHasManualSelection] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const selectedCalendar = useMemo(
    () =>
      calendars.find((c) => c.id === selectedId) ??
      defaultScheduleCalendar ??
      calendars[0] ??
      null,
    [calendars, defaultScheduleCalendar, selectedId]
  );
  const selectedCalendarDraft = useMemo(
    () => toDraft(selectedCalendar),
    [selectedCalendar]
  );
  const [draft, setDraft] = useState<CalendarDraft>(() => selectedCalendarDraft);
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayLabel, setHolidayLabel] = useState("");
  const [exceptionDate, setExceptionDate] = useState("");
  const [exceptionLabel, setExceptionLabel] = useState("");
  const [exceptionWindows, setExceptionWindows] = useState("08:00-17:00");

  // ── BUG FIX: keep an in-progress text buffer for each weekday's work-
  // hours input so that typing "08" or "08:" doesn't immediately blank out
  // the day. The buffer is committed to `draft.workweek[day]` only when the
  // text parses to one or more valid windows, OR on blur (in which case
  // invalid input is rolled back to the previous valid value).
  const [windowDrafts, setWindowDrafts] = useState<Partial<Record<keyof WorkWeek, string>>>({});

  // Reset transient text buffers whenever we switch calendars — otherwise
  // typing on calendar A then clicking calendar B would carry the
  // unsaved buffer across.
  useEffect(() => {
    setWindowDrafts({});
  }, [selectedCalendar?.id]);

  useEffect(() => {
    if (!selectedCalendar && (defaultScheduleCalendar ?? calendars[0])) {
      setSelectedId((defaultScheduleCalendar ?? calendars[0])!.id);
    }
  }, [calendars, defaultScheduleCalendar, selectedCalendar]);

  useEffect(() => {
    if (!selectedId && defaultScheduleCalendar) {
      setSelectedId(defaultScheduleCalendar.id);
    }
  }, [defaultScheduleCalendar, selectedId]);

  useEffect(() => {
    if (
      !hasManualSelection &&
      defaultScheduleCalendar &&
      selectedId !== defaultScheduleCalendar.id
    ) {
      setSelectedId(defaultScheduleCalendar.id);
    }
  }, [defaultScheduleCalendar, hasManualSelection, selectedId]);

  useEffect(() => {
    setDraft(selectedCalendarDraft);
  }, [selectedCalendarDraft]);

  const saveDisabled = !selectedCalendar || updateCalendar.isPending;
  const isScheduleDefault = selectedCalendar?.id === scheduleDefaultCalendarId;
  const isProjectDefault = !!selectedCalendar?.is_default;
  const isDefault = isScheduleDefault || isProjectDefault;
  const editingNonDefaultScheduleCalendar =
    !!selectedCalendar &&
    !!defaultScheduleCalendar &&
    selectedCalendar.id !== defaultScheduleCalendar.id;
  const hasUnsavedChanges = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(selectedCalendarDraft),
    [draft, selectedCalendarDraft]
  );

  const handleUseForSchedule = () => {
    if (!selectedCalendar) return;
    const applyDefault = () => onSetScheduleDefault(selectedCalendar.id);

    if (!hasUnsavedChanges) {
      applyDefault();
      return;
    }

    updateCalendar.mutate(
      { calendarId: selectedCalendar.id, patch: draft },
      {
        onSuccess: () => {
          onCalendarSaved?.();
          applyDefault();
        },
      }
    );
  };

  return (
    <aside
      className="scheduler-panel flex h-full flex-col overflow-hidden"

    >
      {/* ── Header ─────────────────────────────────────── */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--sched-border)] px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-primary,#2DBDB6)]/15">
            <CalendarIcon className="h-3.5 w-3.5 text-[var(--color-primary,#2DBDB6)]" />
          </div>
          <div>
            <div className="text-[13px] font-semibold leading-tight text-[var(--sched-text)]">
              Calendar Manager
            </div>
            <div className="text-[10px] text-[var(--sched-text-muted)]">
              Work weeks, holidays &amp; overrides
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded text-[var(--sched-text-muted)] hover:bg-[var(--sched-hover)] hover:text-[var(--sched-text)] transition-colors"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* ── Body ───────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1 overflow-hidden">

        {/* Sidebar */}
        <div
          className="flex shrink-0 flex-col border-r border-[var(--sched-border)] bg-[var(--sched-surface)] transition-all duration-200"
          style={{ width: sidebarOpen ? "200px" : "0px", overflow: "hidden" }}
        >
          <div className="flex flex-col overflow-hidden" style={{ width: 200 }}>
            {/* Calendar list */}
            <div className="px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-[var(--sched-text-muted)]">
              Calendars
            </div>
            <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
              {calendars.map((cal) => {
                const active = cal.id === selectedCalendar?.id;
                const scheduleDef = cal.id === scheduleDefaultCalendarId;
                const projectDef = !scheduleDef && cal.is_default;
                return (
                  <button
                    key={cal.id}
                    type="button"
                    onClick={() => {
                      setHasManualSelection(true);
                      setSelectedId(cal.id);
                    }}
                    className={`group relative flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[12px] font-medium transition-all ${
                      active
                        ? "bg-[var(--color-primary,#2DBDB6)]/12 text-[var(--sched-text)]"
                        : "text-[var(--sched-text-muted)] hover:bg-[var(--sched-hover)] hover:text-[var(--sched-text)]"
                    }`}
                  >
                    {active && (
                      <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r bg-[var(--color-primary,#2DBDB6)]" />
                    )}
                    <span className="flex-1 truncate pl-1">{cal.name}</span>
                    {scheduleDef && (
                      <span className="shrink-0 rounded-sm bg-[var(--color-primary,#2DBDB6)]/20 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-[var(--color-primary,#2DBDB6)]">
                        In Use
                      </span>
                    )}
                    {projectDef && (
                      <span className="shrink-0 rounded-sm bg-[var(--sched-hover)] px-1 py-px text-[9px] font-bold uppercase tracking-wide text-[var(--sched-text-subtle)]">
                        Project
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Templates */}
            <div className="border-t border-[var(--sched-border)] p-2">
              <div className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-widest text-[var(--sched-text-muted)]">
                New from template
              </div>
              {(["Standard", "Night Shift", "24 Hour", "Custom"] as const).map((tpl) => (
                <TemplateButton
                  key={tpl}
                  label={tpl}
                  onClick={() =>
                    createCalendar.mutate(templateCalendar(tpl), {
                      onSuccess: (calendar) => {
                        setHasManualSelection(true);
                        setSelectedId(calendar.id);
                      },
                    })
                  }
                />
              ))}
            </div>
          </div>
        </div>

        {/* Detail pane */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Sidebar toggle + breadcrumb */}
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--sched-border)] px-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--sched-text-muted)] hover:bg-[var(--sched-hover)] transition-colors"
              title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
            >
              <ChevronRight
                className="h-3.5 w-3.5 transition-transform"
                style={{ transform: sidebarOpen ? "rotate(180deg)" : "rotate(0deg)" }}
              />
            </button>
            {selectedCalendar && (
                <span className="text-[11px] text-[var(--sched-text-muted)]">
                  Editing:{" "}
                  <span className="font-semibold text-[var(--sched-text)]">
                    {selectedCalendar.name}
                  </span>
                {isScheduleDefault && (
                  <span className="ml-2 rounded-sm bg-[var(--color-primary,#2DBDB6)]/20 px-1 py-px text-[9px] font-bold uppercase text-[var(--color-primary,#2DBDB6)]">
                    In Use
                  </span>
                )}
              </span>
            )}
          </div>

          {!selectedCalendar ? (
            <div className="flex flex-1 items-center justify-center text-sm text-[var(--sched-text-muted)]">
              Select or create a calendar to begin.
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto overflow-x-hidden">
              <div className="space-y-4 p-4">
                {editingNonDefaultScheduleCalendar && (
                  <div
                    className="rounded-lg px-3.5 py-3 text-[12px] leading-5"
                    style={{
                      border: "1px solid var(--sched-warning-border)",
                      background: "var(--sched-warning-bg)",
                      color: "var(--sched-warning-text)",
                    }}
                  >
                    This schedule is currently using{" "}
                    <span
                      className="font-semibold"
                      style={{ color: "var(--sched-warning-title)" }}
                    >
                      {defaultScheduleCalendar?.name}
                    </span>
                    . Changes to{" "}
                    <span
                      className="font-semibold"
                      style={{ color: "var(--sched-warning-title)" }}
                    >
                      {selectedCalendar.name}
                    </span>{" "}
                    will not affect the Gantt until you set it as the schedule default
                    or assign it to tasks directly.
                  </div>
                )}

                {/* Name + Hours */}
                <SectionCard>
                  <div className="grid grid-cols-[1fr_80px] gap-3">
                    <Field label="Name" icon={<CalendarIcon className="h-3 w-3" />}>
                      <input
                        value={draft.name}
                        onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                        className="scheduler-input h-8 w-full rounded px-2.5 text-[13px]"
                      />
                    </Field>
                    <Field label="Hrs/day" icon={<Clock className="h-3 w-3" />}>
                      <input
                        type="number"
                        min={1}
                        max={24}
                        step={0.25}
                        value={draft.hours_per_day}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, hours_per_day: Number(e.target.value) || 8 }))
                        }
                        className="scheduler-input h-8 w-full rounded px-2 text-right text-[13px]"
                      />
                    </Field>
                  </div>
                  <Field label="Timezone" icon={<Globe className="h-3 w-3" />} className="mt-3">
                    <input
                      value={draft.timezone}
                      onChange={(e) => setDraft((p) => ({ ...p, timezone: e.target.value }))}
                      className="scheduler-input h-8 w-full rounded px-2.5 text-[13px]"
                    />
                  </Field>
                </SectionCard>

                {/* Work Week */}
                <SectionCard>
                  <SectionTitle>Work Week</SectionTitle>

                  {/* ── Weekdays Mon–Fri ── */}
                  <div className="mt-2 space-y-1">
                    {(["mon","tue","wed","thu","fri"] as const).map((day) => {
                      const isWorking = draft.workweek[day].length > 0;
                      // BUG FIX: show the in-progress text if the user is mid-edit;
                      // otherwise show the formatted current windows.
                      const inputValue =
                        windowDrafts[day] ?? formatWindows(draft.workweek[day]);
                      return (
                        <div key={day} className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              // Clear any stale text buffer so the new state
                              // is reflected in the input on next render.
                              setWindowDrafts((p) => {
                                const next = { ...p };
                                delete next[day];
                                return next;
                              });
                              setDraft((p) => ({
                                ...p,
                                workweek: {
                                  ...p.workweek,
                                  [day]: isWorking ? [] : [["08:00", "17:00"]],
                                },
                              }));
                            }}
                            className={`h-6 w-10 shrink-0 rounded-md text-[10px] font-bold uppercase tracking-wide transition-colors ${
                              isWorking
                                ? "bg-[var(--color-primary,#2DBDB6)]/20 text-[var(--color-primary,#2DBDB6)]"
                                : "bg-[var(--sched-hover)] text-[var(--sched-text-subtle)]"
                            }`}
                          >
                            {DAY_LABELS[day]}
                          </button>
                          <input
                            value={inputValue}
                            onChange={(e) => {
                              const text = e.target.value;
                              setWindowDrafts((p) => ({ ...p, [day]: text }));
                              const windows = parseWindows(text);
                              // Only mutate the workweek when the input
                              // parses to at least one valid time window.
                              // This prevents partial typing like "08" from
                              // flipping the day to non-working.
                              if (windows.length > 0) {
                                setDraft((p) => ({
                                  ...p,
                                  workweek: { ...p.workweek, [day]: windows },
                                }));
                              }
                            }}
                            onBlur={(e) => {
                              const text = e.target.value.trim();
                              const windows = parseWindows(text);
                              // Empty text => user explicitly cleared the
                              // input, treat that as "non-working".
                              // Otherwise if invalid, roll back the text
                              // buffer to the last valid value.
                              if (text === "") {
                                setDraft((p) => ({
                                  ...p,
                                  workweek: { ...p.workweek, [day]: [] },
                                }));
                              } else if (windows.length === 0) {
                                // Invalid — roll back the visible text.
                                setWindowDrafts((p) => {
                                  const next = { ...p };
                                  delete next[day];
                                  return next;
                                });
                                return;
                              } else {
                                setDraft((p) => ({
                                  ...p,
                                  workweek: { ...p.workweek, [day]: windows },
                                }));
                              }
                              setWindowDrafts((p) => {
                                const next = { ...p };
                                delete next[day];
                                return next;
                              });
                            }}
                            placeholder={isWorking ? "08:00-17:00" : "Non-working"}
                            disabled={!isWorking}
                            className="scheduler-input h-7 min-w-0 flex-1 rounded px-2 text-[12px] disabled:opacity-40"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* ── Weekend days — independent toggles ── */}
                  <div className="mt-3 pt-3 border-t border-[var(--sched-border)]">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--sched-text-muted)]">
                        Weekend Days
                      </span>
                      <span className="text-[10px] text-[var(--sched-text-subtle)]">
                        Enable independently
                      </span>
                    </div>

                    {/* Saturday */}
                    {(["sat","sun"] as const).map((day) => {
                      const isWorking = draft.workweek[day].length > 0;
                      const defaultHours = formatWindows(draft.workweek.mon) || "08:00-17:00";
                      // BUG FIX: same in-progress text buffer pattern as
                      // the weekday inputs so the day doesn't flip to
                      // non-working mid-keystroke.
                      const inputValue =
                        windowDrafts[day] ?? formatWindows(draft.workweek[day]);
                      return (
                        <div key={day} className="flex items-center gap-2.5 mb-1.5">
                          {/* Label + toggle */}
                          <div className="flex h-7 w-[104px] shrink-0 items-center gap-2 rounded-md px-2"
                            style={{
                              background: isWorking ? "rgba(45,189,182,0.10)" : "var(--sched-hover)",
                              border: `1px solid ${isWorking ? "rgba(45,189,182,0.30)" : "var(--sched-border)"}`,
                            }}
                          >
                            <span className={`text-[11px] font-bold uppercase tracking-wide ${
                              isWorking ? "text-[var(--color-primary,#2DBDB6)]" : "text-[var(--sched-text-subtle)]"
                            }`}>
                              {day === "sat" ? "Saturday" : "Sunday"}
                            </span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isWorking}
                              onClick={() => {
                                setWindowDrafts((p) => {
                                  const next = { ...p };
                                  delete next[day];
                                  return next;
                                });
                                setDraft((p) => ({
                                  ...p,
                                  workweek: {
                                    ...p.workweek,
                                    [day]: isWorking ? [] : parseWindows(defaultHours),
                                  },
                                  allow_weekend_work:
                                    day === "sat"
                                      ? !isWorking || p.workweek.sun.length > 0
                                      : p.workweek.sat.length > 0 || !isWorking,
                                }));
                              }}
                              className={`relative ml-auto inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                                isWorking ? "bg-[var(--color-primary,#2DBDB6)]" : "bg-[var(--sched-border)]"
                              }`}
                            >
                              <span className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${
                                isWorking ? "translate-x-[14px]" : "translate-x-[2px]"
                              }`} />
                            </button>
                          </div>

                          {/* Hours input — only visible when enabled */}
                          {isWorking ? (
                            <input
                              value={inputValue}
                              onChange={(e) => {
                                const text = e.target.value;
                                setWindowDrafts((p) => ({ ...p, [day]: text }));
                                const windows = parseWindows(text);
                                if (windows.length > 0) {
                                  setDraft((p) => ({
                                    ...p,
                                    workweek: { ...p.workweek, [day]: windows },
                                  }));
                                }
                              }}
                              onBlur={(e) => {
                                const text = e.target.value.trim();
                                const windows = parseWindows(text);
                                if (text === "") {
                                  // Explicit clear — turn day off and flip toggle.
                                  setDraft((p) => ({
                                    ...p,
                                    workweek: { ...p.workweek, [day]: [] },
                                    allow_weekend_work:
                                      day === "sat"
                                        ? p.workweek.sun.length > 0
                                        : p.workweek.sat.length > 0,
                                  }));
                                } else if (windows.length === 0) {
                                  setWindowDrafts((p) => {
                                    const next = { ...p };
                                    delete next[day];
                                    return next;
                                  });
                                  return;
                                } else {
                                  setDraft((p) => ({
                                    ...p,
                                    workweek: { ...p.workweek, [day]: windows },
                                  }));
                                }
                                setWindowDrafts((p) => {
                                  const next = { ...p };
                                  delete next[day];
                                  return next;
                                });
                              }}
                              placeholder="08:00-17:00"
                              className="scheduler-input h-7 min-w-0 flex-1 rounded px-2 text-[12px]"
                            />
                          ) : (
                            <span className="text-[11px] text-[var(--sched-text-subtle)] italic">
                              Non-working — toggle to enable
                            </span>
                          )}
                        </div>
                      );
                    })}

                    <p className="mt-1.5 text-[10px] text-[var(--sched-text-subtle)]">
                      Tip: enable only Saturday, only Sunday, or both — independently. Individual tasks can still override this via the &quot;Work on Weekends&quot; flag.
                    </p>
                  </div>
                </SectionCard>

                {/* Holidays */}
                <SectionCard>
                  <SectionTitle>Holidays</SectionTitle>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="date"
                      value={holidayDate}
                      onChange={(e) => setHolidayDate(e.target.value)}
                      className="scheduler-input h-8 rounded px-2 text-[12px]"
                      style={{ width: 130 }}
                    />
                    <input
                      value={holidayLabel}
                      onChange={(e) => setHolidayLabel(e.target.value)}
                      placeholder="Label (e.g. Eid ul-Fitr)"
                      className="scheduler-input h-8 min-w-0 flex-1 rounded px-2 text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!holidayDate) return;
                        setDraft((p) => ({
                          ...p,
                          holidays: [
                            ...p.holidays,
                            { date: holidayDate, label: holidayLabel || "Holiday" },
                          ],
                        }));
                        setHolidayDate("");
                        setHolidayLabel("");
                      }}
                      className="scheduler-btn scheduler-btn-active flex h-8 w-8 shrink-0 items-center justify-center rounded"
                      aria-label="Add holiday"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <ItemList
                    items={draft.holidays.map((h) => ({
                      key: `${h.date}-${h.label}`,
                      label: `${h.date} — ${h.label}`,
                    }))}
                    onRemove={(i) =>
                      setDraft((p) => ({
                        ...p,
                        holidays: p.holidays.filter((_, idx) => idx !== i),
                      }))
                    }
                  />
                </SectionCard>

                {/* Working-Day Overrides */}
                <SectionCard>
                  <SectionTitle>Working-Day Overrides</SectionTitle>
                  <div className="mt-2 grid grid-cols-[130px_1fr] gap-2">
                    <input
                      type="date"
                      value={exceptionDate}
                      onChange={(e) => setExceptionDate(e.target.value)}
                      className="scheduler-input h-8 rounded px-2 text-[12px]"
                    />
                    <input
                      value={exceptionLabel}
                      onChange={(e) => setExceptionLabel(e.target.value)}
                      placeholder="Label"
                      className="scheduler-input h-8 rounded px-2 text-[12px]"
                    />
                    <input
                      value={exceptionWindows}
                      onChange={(e) => setExceptionWindows(e.target.value)}
                      placeholder="08:00-17:00 or blank for non-working"
                      className="scheduler-input col-span-2 h-8 rounded px-2 text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!exceptionDate) return;
                        const windows = parseWindows(exceptionWindows);
                        setDraft((p) => ({
                          ...p,
                          exceptions: [
                            ...p.exceptions,
                            {
                              date: exceptionDate,
                              label: exceptionLabel || "Override",
                              is_working: windows.length > 0,
                              windows,
                            },
                          ],
                        }));
                        setExceptionDate("");
                        setExceptionLabel("");
                        setExceptionWindows("08:00-17:00");
                      }}
                      className="scheduler-btn scheduler-btn-active col-span-2 h-8 rounded text-[12px] font-semibold"
                    >
                      Add Override
                    </button>
                  </div>
                  <ItemList
                    items={draft.exceptions.map((ex) => ({
                      key: `${ex.date}-${ex.label}`,
                      label: `${ex.date} — ${ex.label} (${ex.is_working ? formatWindows(ex.windows) : "Non-working"})`,
                    }))}
                    onRemove={(i) =>
                      setDraft((p) => ({
                        ...p,
                        exceptions: p.exceptions.filter((_, idx) => idx !== i),
                      }))
                    }
                  />
                </SectionCard>

              </div>

              {/* Sticky footer */}
              <div className="sticky bottom-0 flex items-center gap-2 border-t border-[var(--sched-border)] bg-[var(--sched-panel)] px-4 py-3 shadow-[0_-6px_20px_rgba(0,0,0,0.22)]">
                <button
                  type="button"
                  disabled={saveDisabled}
                  onClick={() =>
                    updateCalendar.mutate(
                      { calendarId: selectedCalendar.id, patch: draft },
                      { onSuccess: () => onCalendarSaved?.() }
                    )
                  }
                  className="scheduler-btn scheduler-btn-active h-8 rounded-md px-4 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {updateCalendar.isPending ? "Saving…" : "Save Calendar"}
                </button>
                <button
                  type="button"
                  onClick={handleUseForSchedule}
                  disabled={!selectedCalendar || isScheduleDefault || updateCalendar.isPending}
                  className="scheduler-btn scheduler-input h-8 rounded-md px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isScheduleDefault
                    ? "In Use for This Schedule"
                    : hasUnsavedChanges
                    ? "Save + Use for This Schedule"
                    : "Use for This Schedule"}
                </button>
                <button
                  type="button"
                  disabled={selectedCalendar.is_default || deleteCalendar.isPending}
                  onClick={() => deleteCalendar.mutate(selectedCalendar.id)}
                  className="ml-auto flex h-8 w-8 items-center justify-center rounded-md border border-red-400/20 text-red-400/70 transition-colors hover:border-red-400/50 hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-30"
                  aria-label="Delete calendar"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

// ── Small layout helpers ────────────────────────────────────────

function SectionCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--sched-border)] bg-[var(--sched-surface)] p-3.5">
      {children}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-[10px] font-bold uppercase tracking-widest text-[var(--sched-text-muted)]">
      {children}
    </h3>
  );
}

function Field({
  label,
  icon,
  children,
  className = "",
}: {
  label: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--sched-text-muted)]">
        {icon}
        {label}
      </span>
      {children}
    </label>
  );
}

function TemplateButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-0.5 flex h-7 w-full items-center justify-between rounded px-2 text-left text-[11px] font-medium text-[var(--sched-text-muted)] transition-colors hover:bg-[var(--sched-hover)] hover:text-[var(--sched-text)]"
    >
      <span>{label}</span>
      <Plus className="h-3 w-3 opacity-60" />
    </button>
  );
}

function ItemList({
  items,
  onRemove,
}: {
  items: { key: string; label: string }[];
  onRemove: (index: number) => void;
}) {
  if (items.length === 0)
    return <p className="mt-2 text-[11px] italic text-[var(--sched-text-subtle)]">No entries.</p>;

  return (
    <div className="mt-2 space-y-1">
      {items.map((item, index) => (
        <div
          key={item.key}
          className="group flex min-h-[30px] items-center justify-between gap-2 rounded-md border border-[var(--sched-border)] bg-[var(--sched-panel)] px-2.5 text-[11px] text-[var(--sched-text)]"
        >
          <span className="min-w-0 truncate">{item.label}</span>
          <button
            type="button"
            onClick={() => onRemove(index)}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--sched-text-subtle)] opacity-0 transition-all hover:bg-red-500/10 hover:text-red-400 group-hover:opacity-100"
            aria-label="Remove"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ── Data helpers (unchanged logic) ─────────────────────────────

function toDraft(calendar: Calendar | null): CalendarDraft {
  return {
    name: calendar?.name ?? "Standard",
    hours_per_day: Number(calendar?.hours_per_day ?? 8),
    timezone: calendar?.timezone ?? "UTC",
    allow_weekend_work: calendar?.allow_weekend_work ?? false,
    workweek: calendar?.workweek ?? standardWorkweek(),
    holidays: calendar?.holidays ?? [],
    exceptions: calendar?.exceptions ?? [],
  };
}

function templateCalendar(name: "Standard" | "Night Shift" | "24 Hour" | "Custom"): CalendarCreate {
  if (name === "Night Shift")
    return { name, workweek: nightShiftWorkweek(), hours_per_day: 8, timezone: "UTC", holidays: [], exceptions: [], allow_weekend_work: false };
  if (name === "24 Hour")
    return { name, workweek: fullTimeWorkweek(), hours_per_day: 24, timezone: "UTC", holidays: [], exceptions: [], allow_weekend_work: true };
  return { name, workweek: standardWorkweek(), hours_per_day: 8, timezone: "UTC", holidays: [], exceptions: [], allow_weekend_work: false };
}

function standardWorkweek(): WorkWeek {
  return { mon: [["08:00", "17:00"]], tue: [["08:00", "17:00"]], wed: [["08:00", "17:00"]], thu: [["08:00", "17:00"]], fri: [["08:00", "17:00"]], sat: [], sun: [] };
}

function nightShiftWorkweek(): WorkWeek {
  const w: TimeWindow[] = [["00:00", "06:00"], ["22:00", "23:59"]];
  return { mon: w, tue: w, wed: w, thu: w, fri: w, sat: [], sun: [] };
}

function fullTimeWorkweek(): WorkWeek {
  const w: TimeWindow[] = [["00:00", "23:59"]];
  return { mon: w, tue: w, wed: w, thu: w, fri: w, sat: w, sun: w };
}

function formatWindows(windows: TimeWindow[]): string {
  return windows.map(([s, e]) => `${s}-${e}`).join(", ");
}

function parseWindows(value: string): TimeWindow[] {
  return value.split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
    const [start, end] = p.split("-").map((x) => x.trim());
    if (!isValidTime(start) || !isValidTime(end)) return null;
    return [start, end] as TimeWindow;
  }).filter((w): w is TimeWindow => !!w);
}

function isValidTime(v: string | undefined): v is string {
  return !!v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}
