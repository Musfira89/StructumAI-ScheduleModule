"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import api from "@/lib/api-client";

interface Project {
  id: string;
  name: string;
}

export default function Home() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    let cancelled = false;

    // If the user already passed ?projectId=X (matches plans deep-link
    // pattern), respect it directly.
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
          setEmpty(true);
        }
      } catch {
        // 401 is handled by api-client (redirect to login). Other errors
        // fall through and show the loader; the user can refresh.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  if (empty) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-editor,#1E1E22)] px-6 text-center">
        <div className="max-w-sm">
          <h1 className="text-lg font-semibold text-[var(--text-bright,#FAFAFA)]">
            No projects yet
          </h1>
          <p className="mt-2 text-[12px] text-[var(--text-secondary,#A1A1AA)]">
            Create a project in Structum to start scheduling.
          </p>
        </div>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-editor,#1E1E22)]">
      <Loader2
        className="h-6 w-6 animate-spin"
        style={{ color: "var(--brand-teal,#2DBDB6)" }}
      />
    </div>
  );
}
