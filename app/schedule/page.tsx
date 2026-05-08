"use client";

// /schedule/schedule  → resolve the user's first project and route them
// to /schedule/[id]. Same redirector pattern as app/page.tsx so no demo
// DEFAULT_PROJECT_ID leaks through if someone lands here directly.

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import api from "@/lib/api-client";

interface Project {
  id: string;
}

export default function ScheduleIndexPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    let cancelled = false;

    const fromQuery = searchParams.get("projectId");
    if (fromQuery) {
      router.replace(`/schedule/${fromQuery}`);
      return;
    }

    (async () => {
      try {
        const res = await api.get<{ data: Project[] | null }>("/api/v1/projects");
        if (cancelled) return;
        const list = res.data?.data ?? [];
        if (list.length > 0) {
          router.replace(`/schedule/${list[0].id}`);
        } else {
          router.replace("/");
        }
      } catch {
        // 401 → api-client handles login redirect.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-editor,#1E1E22)]">
      <Loader2
        className="h-6 w-6 animate-spin"
        style={{ color: "var(--brand-teal,#2DBDB6)" }}
      />
    </div>
  );
}
