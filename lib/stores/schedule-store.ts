import { create } from "zustand";
import type { Schedule } from "@/types";

interface ScheduleState {
  schedule: Schedule | null;
  schedules: Schedule[]; // list for project-level selector
  loading: boolean;

  setSchedule: (schedule: Schedule) => void;
  updateSchedule: (patch: Partial<Schedule>) => void;
  setSchedules: (list: Schedule[]) => void;
  setLoading: (loading: boolean) => void;
  clear: () => void;
}

export const useScheduleStore = create<ScheduleState>((set) => ({
  schedule: null,
  schedules: [],
  loading: false,

  setSchedule: (schedule) => set({ schedule }),
  updateSchedule: (patch) =>
    set((s) => ({
      schedule: s.schedule ? { ...s.schedule, ...patch } : null,
    })),
  setSchedules: (list) => set({ schedules: list }),
  setLoading: (loading) => set({ loading }),
  clear: () => set({ schedule: null, schedules: [], loading: false }),
}));