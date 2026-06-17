"use client";

// Anchored project picker. Ported from structum-plans/app/components/ProjectSwitcher.tsx,
// adapted to use schedule's axios api-client and route into /schedule/[projectId].

import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ChevronDown, Search, Loader2, FolderOpen, MapPin } from "lucide-react";
import api from "@/lib/api-client";

interface Project {
  id: string;
  name: string;
  status: string;
  location: string | null;
}

interface ProjectSwitcherProps {
  currentProjectId?: string;
}

const STATUS_CLASS: Record<string, string> = {
  active: "bg-status-success",
  planning: "bg-status-warning",
  completed: "bg-status-info",
};

const PAD = 12;
const MARGIN = 8;
const POPOVER_CHROME = 100;
const LIST_MIN = 160;
const LIST_MAX = 280;
const MIN_PANEL_W = 280;
const MAX_PANEL_W = 400;

type PanelPos = { top: number; left: number; width: number; maxH: number };

function computePanelPosition(rect: DOMRect): PanelPos {
  if (typeof window === "undefined") {
    return { top: MARGIN, left: PAD, width: MIN_PANEL_W, maxH: LIST_MIN };
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const width = Math.min(
    Math.max(rect.width, MIN_PANEL_W),
    Math.min(MAX_PANEL_W, vw - PAD * 2)
  );
  let left = rect.left;
  if (left + width > vw - PAD) left = vw - width - PAD;
  left = Math.max(PAD, left);

  const topBelow = rect.bottom + MARGIN;
  const spaceBelow = vh - topBelow - PAD;
  const spaceAbove = rect.top - PAD;

  const rawListBelow = spaceBelow - POPOVER_CHROME;
  const rawListAbove = spaceAbove - POPOVER_CHROME;

  const preferBelow =
    rawListBelow >= LIST_MIN ||
    (rawListBelow >= rawListAbove && rawListBelow > 0);

  let top: number;
  let maxH: number;

  if (preferBelow) {
    top = topBelow;
    maxH = Math.min(LIST_MAX, Math.max(LIST_MIN, Math.max(rawListBelow, 0)));
  } else {
    maxH = Math.min(LIST_MAX, Math.max(LIST_MIN, Math.max(rawListAbove, 0)));
    top = rect.top - MARGIN - POPOVER_CHROME - maxH;
    top = Math.max(PAD, top);
  }

  const total = POPOVER_CHROME + maxH;
  if (top + total > vh - PAD) {
    top = Math.max(PAD, vh - PAD - total);
  }
  if (top < PAD) {
    top = PAD;
    const loose = vh - PAD - top - POPOVER_CHROME;
    maxH = Math.min(LIST_MAX, Math.max(LIST_MIN, loose));
  }

  return { top, left, width, maxH };
}

export function ProjectSwitcher({ currentProjectId }: ProjectSwitcherProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [panelPos, setPanelPos] = useState<PanelPos | null>(null);
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const current = projects.find((p) => p.id === currentProjectId);

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadProjects = useCallback(async () => {
    if (projects.length > 0) return;
    setLoading(true);
    try {
      const res = await api.get<{ data: Project[] | null }>("/api/v1/projects");
      if (res.data?.data) setProjects(res.data.data);
    } catch {
      // 401 is handled by api-client redirect; other errors leave list empty.
    } finally {
      setLoading(false);
    }
  }, [projects.length]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const syncPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    setPanelPos(computePanelPosition(el.getBoundingClientRect()));
  }, []);

  const openSwitcher = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    syncPosition();
    setOpen(true);
    void loadProjects();
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [loadProjects, syncPosition]);

  useLayoutEffect(() => {
    if (!open) {
      setPanelPos(null);
      return;
    }
    syncPosition();
  }, [open, syncPosition]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => syncPosition();
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, syncPosition]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        if (open) setOpen(false);
        else openSwitcher();
      }
      if (e.key === "Escape" && open) setOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, openSwitcher]);

  const filtered = query.trim()
    ? projects.filter(
        (p) =>
          p.name.toLowerCase().includes(query.toLowerCase()) ||
          (p.location ?? "").toLowerCase().includes(query.toLowerCase())
      )
    : projects;

  function selectProject(id: string) {
    setOpen(false);
    if (id === currentProjectId) return;
    router.push(`/schedule/${id}`);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (filtered[activeIndex]) selectProject(filtered[activeIndex].id);
    }
  }

  useEffect(() => {
    const item = listRef.current?.children[activeIndex] as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const showPanel = open && mounted && panelPos !== null;

  const overlay = showPanel ? (
    <>
      <div
        className="fixed inset-0 z-[200] bg-brand-deep/45"
        aria-hidden
        onClick={() => setOpen(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search projects"
        className="popover-panel-enter fixed z-[210] flex max-h-[min(420px,calc(100vh-24px))] min-h-[260px] min-w-[280px] flex-col overflow-hidden rounded-[var(--radius-large)] border border-border-popover bg-surface-popover shadow-2xl ring-1 ring-brand-deep/5"
        style={{
          top: panelPos!.top,
          left: panelPos!.left,
          width: panelPos!.width,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center gap-2.5 border-b border-border-popover px-3 py-2.5"
          style={{ background: "color-mix(in srgb, var(--brand-teal,#2DBDB6) 12%, transparent)" }}
        >
          <Search size={15} className="shrink-0 text-brand-primary" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search projects…"
            style={{ color: "var(--text-primary)" }}
            className="min-w-0 flex-1 bg-transparent text-[13px] placeholder:opacity-60 outline-none"
          />
          {loading && (
            <Loader2 size={14} className="shrink-0 animate-spin text-brand-primary" />
          )}
          <kbd
            className="hidden shrink-0 rounded-[var(--radius-base)] border border-border-popover bg-surface-popover px-1.5 py-0.5 text-[10px] font-medium sm:inline"
            style={{ color: "var(--text-secondary)" }}
          >
            esc
          </kbd>
        </div>

        <div
          ref={listRef}
          className="min-h-[160px] flex-1 overflow-y-auto overscroll-contain py-1"
          style={{ maxHeight: panelPos!.maxH }}
        >
          {filtered.length === 0 && !loading && (
            <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
              <FolderOpen
                className="mb-3 text-brand-primary/25"
                size={32}
                strokeWidth={1.25}
              />
              <p className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>
                No projects found
              </p>
              <p
                className="mt-1 max-w-[240px] text-xs leading-relaxed"
                style={{ color: "var(--text-secondary)" }}
              >
                {query.trim()
                  ? "Try a different search."
                  : "Create a project in Structum to see it here."}
              </p>
            </div>
          )}
          {filtered.map((project, i) => (
            <button
              key={project.id}
              type="button"
              onClick={() => selectProject(project.id)}
              className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                i === activeIndex
                  ? "bg-brand-primary/10"
                  : "hover:bg-surface-popover-muted"
              } ${project.id === currentProjectId ? "opacity-70" : ""}`}
            >
              <div
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  STATUS_CLASS[project.status] ?? "bg-text-secondary/40"
                }`}
              />
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-[13px] font-semibold"
                  style={{ color: "var(--text-primary)" }}
                >
                  {project.name}
                </p>
                {project.location && (
                  <p
                    className="mt-0.5 flex items-center gap-1 text-[11px]"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    <MapPin size={9} className="shrink-0" />
                    <span className="truncate">{project.location}</span>
                  </p>
                )}
              </div>
              {project.id === currentProjectId && (
                <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-brand-primary">
                  Current
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-3 border-t border-border-popover bg-surface-popover-muted/80 px-3 py-2">
          <span className="text-[10px]" style={{ color: "var(--text-secondary)" }}>
            ↑↓ navigate
          </span>
          <span className="text-[10px]" style={{ color: "var(--text-secondary)" }}>
            ↵ select
          </span>
          <span
            className="ml-auto tabular-nums text-[10px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {filtered.length} {filtered.length === 1 ? "project" : "projects"}
          </span>
        </div>
      </div>
    </>
  ) : open && mounted ? (
    <div
      className="fixed inset-0 z-[200] bg-brand-deep/45"
      aria-hidden
      onClick={() => setOpen(false)}
    />
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) setOpen(false);
          else openSwitcher();
        }}
        // Theme-aware via CSS vars (--bg-panel / --border-default /
        // --text-primary flip between schedule's dark + [data-theme="light"]).
        style={{
          background: "var(--bg-panel)",
          border: "1px solid var(--border-default)",
          color: "var(--text-primary)",
        }}
        className="project-switcher-trigger group flex max-w-[260px] shrink-0 items-center gap-2 rounded-[var(--radius-base)] px-3 py-1.5 transition-colors hover:opacity-90"
      >
        <FolderOpen size={12} className="shrink-0 text-brand-primary" />
        <span className="truncate text-[12px] font-medium">
          {current?.name ?? "Select project"}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <span
            className="hidden text-[9px] lg:inline"
            style={{ color: "var(--text-tertiary)" }}
          >
            ⌘K
          </span>
          <ChevronDown
            size={10}
            style={{ color: "var(--text-secondary)" }}
            className={`transition-transform ${open ? "rotate-180" : ""}`}
          />
        </div>
      </button>

      {mounted && overlay ? createPortal(overlay, document.body) : null}
    </>
  );
}
