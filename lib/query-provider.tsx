"use client";

import {
  QueryClient,
  QueryClientProvider,
  dehydrate,
  hydrate,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Toaster } from "sonner";

// ──────────────────────────────────────────────────────────────────────
// Caching strategy:
// • staleTime 5m  → within 5 minutes of fetch the data is treated as fresh,
//                   so navigation back to a page is instant (no spinner,
//                   no refetch).
// • gcTime 30m    → React Query keeps the data in memory for 30 minutes
//                   even when no component is subscribed.
// • sessionStorage persistence → the entire query cache is mirrored to
//                   sessionStorage so a hard reload (or moving between tabs
//                   in the same session) reuses the previous response.
// • Hydration runs SYNCHRONOUSLY inside the QueryClient initializer, so
//                   the very first render after revisiting a page already
//                   sees cached data — no flash of the loading spinner.
// ──────────────────────────────────────────────────────────────────────

// IMPORTANT: bump this version any time the persistence shape, the
// retry/dehydration policy, or the API response envelope changes.
// Old browsers will silently drop the stale entry and refetch — this
// is the single most reliable way to clear bad cached state across
// every user after a deploy without nuking the entire origin.
// v6: schedule list now revalidates on mount (refetchOnMount:"always").
// Bumping the key drops any persisted cache that still holds phantom
// schedule IDs from a previous DB state so users don't have to clear
// their cache manually.
const CACHE_KEY = "structum-query-cache-v6";
const TTL_MS = 30 * 60 * 1000;
const PERSISTED_QUERY_KEYS = new Set([
  "schedule",
  "schedule-bootstrap",
  "schedules",
  "calendars",
  "baseline",
  "views",
  "templates",
]);

function shouldPersistQuery(queryKey: readonly unknown[], data?: unknown) {
  const key = queryKey[0];
  if (typeof key !== "string" || !PERSISTED_QUERY_KEYS.has(key)) {
    return false;
  }
  if (key === "schedule-bootstrap") {
    const payload = data as
      | { tasks?: unknown[]; dependencies?: unknown[] }
      | undefined;
    const taskCount = payload?.tasks?.length ?? 0;
    const dependencyCount = payload?.dependencies?.length ?? 0;
    return taskCount <= 250 && dependencyCount <= 1000;
  }
  return true;
}

function createClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000,
        gcTime: TTL_MS,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // Always revalidate on mount so a same-tab refresh cannot get
        // stuck on hydrated sessionStorage cache.
        refetchOnMount: "always",
        // 4xx errors are intentional — the resource isn't there. Retrying
        // just amplifies the failure and floods the console. Only retry
        // network/5xx errors, and only once.
        retry: (failureCount, error: any) => {
          const status = error?.response?.status;
          if (typeof status === "number" && status >= 400 && status < 500) {
            return false;
          }
          return failureCount < 1;
        },
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(createClient);
  const [toastTheme, setToastTheme] = useState<"light" | "dark">("dark");
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const syncTheme = () => {
      setToastTheme(root.getAttribute("data-theme") === "light" ? "light" : "dark");
    };

    syncTheme();

    const observer = new MutationObserver(syncTheme);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => observer.disconnect();
  }, []);

  // Hydrate AFTER mount, never during the render pass. Hydrating
  // synchronously in `useState` (which we tried first) populates the
  // cache before the first render — the client then renders the loaded
  // workspace while the SSR'd HTML still shows the loading shell, and
  // React throws a hydration mismatch. Doing it in `useEffect` keeps the
  // first client render byte-identical to the SSR output; the cache
  // unlocks on the next render after mount, which is fast enough that
  // back-navigation within the session feels instant thanks to the
  // in-memory cache (gcTime: 30m).
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { timestamp: number; state: unknown };
        if (Date.now() - parsed.timestamp < TTL_MS) {
          hydrate(client, parsed.state as any);
        } else {
          sessionStorage.removeItem(CACHE_KEY);
        }
      }
    } catch {
      sessionStorage.removeItem(CACHE_KEY);
    }
  }, [client]);

  // Persist the cache to sessionStorage whenever it changes, debounced so
  // bursts of mutations don't thrash JSON.stringify on a large cache.
  // Only `success` queries are persisted — we never want to revive a
  // failed 404 query from disk on the next visit.
  useEffect(() => {
    const persist = () => {
      try {
        const dehydrated = dehydrate(client, {
          shouldDehydrateQuery: (query) =>
            query.state.status === "success" &&
            shouldPersistQuery(query.queryKey, query.state.data),
        });
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({ timestamp: Date.now(), state: dehydrated })
        );
      } catch {
        // Quota exceeded or storage disabled — fail silently; in-memory
        // cache still works for the rest of the session.
      }
    };

    const unsubscribe = client.getQueryCache().subscribe(() => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(persist, 900);
    });

    return () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
      unsubscribe();
    };
  }, [client]);

  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster
        position="bottom-right"
        theme={toastTheme}
        toastOptions={{
          style: {
            background: "var(--bg-panel)",
            border: "1px solid var(--border-default)",
            color: "var(--text-primary)",
          },
        }}
      />
    </QueryClientProvider>
  );
}
