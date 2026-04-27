import { create } from "zustand";
import type { Calendar } from "@/types";

interface CalendarState {
  calendars: Calendar[];
  activeCalendar: Calendar | null; // the schedule's default calendar
  loading: boolean;

  setCalendars: (calendars: Calendar[]) => void;
  setActiveCalendar: (cal: Calendar) => void;
  addCalendar: (cal: Calendar) => void;
  updateCalendar: (id: string, patch: Partial<Calendar>) => void;
  deleteCalendar: (id: string) => void;
  setLoading: (loading: boolean) => void;
}

export const useCalendarStore = create<CalendarState>((set, get) => ({
  calendars: [],
  activeCalendar: null,
  loading: false,

  setCalendars: (calendars) => set({ calendars }),
  setActiveCalendar: (cal) => set({ activeCalendar: cal }),
  addCalendar: (cal) => set((s) => ({ calendars: [...s.calendars, cal] })),
  updateCalendar: (id, patch) =>
    set((s) => ({
      calendars: s.calendars.map((c) =>
        c.id === id ? { ...c, ...patch } : c
      ),
      // Also update activeCalendar if it's the one being edited
      activeCalendar: s.activeCalendar?.id === id
        ? { ...s.activeCalendar, ...patch }
        : s.activeCalendar,
    })),
  deleteCalendar: (id) =>
    set((s) => ({
      calendars: s.calendars.filter((c) => c.id !== id),
      // Clear activeCalendar if deleted
      activeCalendar: s.activeCalendar?.id === id ? null : s.activeCalendar,
    })),
  setLoading: (loading) => set({ loading }),
}));