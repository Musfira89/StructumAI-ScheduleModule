"use client";

import { ProjectSwitcher } from "@/app/components/ProjectSwitcher";
import { CalendarRange } from "lucide-react";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-editor,#1E1E22)] px-6 py-12 text-center">
      <div className="flex w-full max-w-md flex-col items-center gap-6">
        <div className="flex flex-col items-center gap-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--brand-teal-dark,#0D4D4D)]/40 ring-1 ring-[var(--brand-teal,#2DBDB6)]/30">
            <CalendarRange size={22} className="text-[var(--brand-teal,#2DBDB6)]" />
          </div>
          <h1 className="text-lg font-semibold text-[var(--text-bright,#FAFAFA)]">
            Scheduling
          </h1>
          <p className="max-w-xs text-[12px] text-[var(--text-secondary,#A1A1AA)]">
            Pick a project to open its Gantt, baseline, and dependency views.
          </p>
        </div>

        <ProjectSwitcher />

        <p className="text-[11px] text-[var(--text-tertiary,#71717A)]">
          Tip: press <kbd className="rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[10px] font-medium text-white/80">⌘K</kbd> anywhere to open the picker.
        </p>
      </div>
    </main>
  );
}
