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

const CACHE_KEY = "structum-query-cache-v3";
const TTL_MS = 30 * 60 * 1000;

function createClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000,
        gcTime: TTL_MS,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        refetchOnMount: false,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(createClient);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  useEffect(() => {
    const persist = () => {
      try {
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({ timestamp: Date.now(), state: dehydrate(client) })
        );
      } catch {
        // Quota exceeded or storage disabled — fail silently; in-memory
        // cache still works for the rest of the session.
      }
    };

    const unsubscribe = client.getQueryCache().subscribe(() => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(persist, 250);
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
        theme="dark"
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
