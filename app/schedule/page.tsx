// app/schedule/page.tsx
// ─────────────────────────────────────────────────────────────
// /schedule  →  /schedule/:defaultProjectId
// Keeps the URL clean if anyone lands here directly.
// ─────────────────────────────────────────────────────────────

import { redirect } from "next/navigation";
import { DEFAULT_PROJECT_ID } from "@/hooks";

export default function ScheduleIndexPage() {
  redirect(`/schedule/${DEFAULT_PROJECT_ID}`);
}