"use client";

/**
 * Command Palette — Cmd-K / Ctrl-K modal that lets the user run any
 * scheduling action without leaving the keyboard. Single-feature
 * that has sold many a SaaS demo.
 *
 * Design choices:
 *   - Fuzzy search over command title + category + keywords.
 *   - Sectioned results (Navigation, Edit, Schedule, Display).
 *   - Up/Down to move, Enter to run, Esc to close.
 *   - When no command is typed, show recently-used commands first
 *     (localStorage). Saves a click on the repeated workflow.
 *   - Open & close are both animated (~120ms) — feels snappy not
 *     instant, which gives the user time to register the modal.
 *
 * Commands are passed in from the workspace so we don't have to
 * couple this component to every piece of business logic. Each
 * command is just `{ id, title, category, run(), keywords?,
 * shortcut? }` — trivial to add new ones.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, ArrowRight, X } from "lucide-react";

export interface PaletteCommand {
  id: string;
  /** Display title — the main thing the user reads. */
  title: string;
  /** Sectioning, e.g. "Navigation", "Schedule", "Edit". */
  category: string;
  /** Optional one-line hint shown right of the title. */
  hint?: string;
  /** Optional shortcut display (e.g. "Ctrl+S"). */
  shortcut?: string;
  /** Extra search terms — e.g. "fit zoom" so "fit" finds "Auto-fit zoom". */
  keywords?: string[];
  /** What to run when the user picks this command. */
  run: () => void;
  /** Optional — disable / dim. */
  disabled?: boolean;
}

interface Props {
  open: boolean;
  onClose: () => void;
  commands: PaletteCommand[];
}

const RECENTS_KEY = "schedulemodule:palette:recents";
const RECENTS_MAX = 6;

function loadRecents(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, RECENTS_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecents(ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      RECENTS_KEY,
      JSON.stringify(ids.slice(0, RECENTS_MAX))
    );
  } catch {
    /* ignore */
  }
}

/** Loose fuzzy match — returns a score, higher = better. 0 = no match. */
function fuzzyScore(needle: string, haystack: string): number {
  const n = needle.toLowerCase();
  const h = haystack.toLowerCase();
  if (!n) return 1;
  if (h === n) return 1000;
  if (h.startsWith(n)) return 500;
  if (h.includes(n)) return 250;
  // Letter-by-letter walk — every needle char must appear in order.
  let hi = 0;
  let score = 0;
  for (let i = 0; i < n.length; i++) {
    const idx = h.indexOf(n[i], hi);
    if (idx === -1) return 0;
    score += 10 - Math.min(9, idx - hi); // closer letters = higher
    hi = idx + 1;
  }
  return score;
}

export function CommandPalette({ open, onClose, commands }: Props) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [recents, setRecents] = useState<string[]>([]);

  // Reset state on open.
  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setRecents(loadRecents());
      // Defer focus so the input is mounted first.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Esc closes; bubble-out clicks close.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) {
      // No query: show recents first, then everything by category.
      const recentSet = new Set(recents);
      const recentCommands = recents
        .map((id) => commands.find((c) => c.id === id))
        .filter((c): c is PaletteCommand => Boolean(c));
      const rest = commands.filter((c) => !recentSet.has(c.id));
      return recentCommands.length > 0
        ? [
            { sectionLabel: "Recent", items: recentCommands },
            { sectionLabel: "All commands", items: rest },
          ]
        : groupByCategory(commands);
    }
    const scored = commands
      .map((c) => {
        const titleScore = fuzzyScore(q, c.title);
        const catScore = fuzzyScore(q, c.category) * 0.4;
        const kwScore =
          c.keywords?.reduce(
            (best, kw) => Math.max(best, fuzzyScore(q, kw) * 0.6),
            0
          ) ?? 0;
        return { c, score: Math.max(titleScore, catScore, kwScore) };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.c);
    return [{ sectionLabel: null, items: scored }];
  }, [query, commands, recents]);

  // Flat list for arrow-key navigation.
  const flat = useMemo(
    () => filtered.flatMap((section) => section.items),
    [filtered]
  );

  // Clamp active index when results shrink.
  useEffect(() => {
    setActiveIdx((idx) => Math.min(idx, Math.max(0, flat.length - 1)));
  }, [flat.length]);

  const runCommand = useCallback(
    (cmd: PaletteCommand) => {
      if (cmd.disabled) return;
      // Move to top of recents.
      const next = [cmd.id, ...recents.filter((id) => id !== cmd.id)].slice(
        0,
        RECENTS_MAX
      );
      setRecents(next);
      saveRecents(next);
      onClose();
      // Defer the actual command so React can unmount the modal first
      // — avoids stale-focus issues if the command opens another modal.
      requestAnimationFrame(() => cmd.run());
    },
    [recents, onClose]
  );

  const handleInputKey = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => Math.min(flat.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const cmd = flat[activeIdx];
        if (cmd) runCommand(cmd);
      } else if (e.key === "Home") {
        e.preventDefault();
        setActiveIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setActiveIdx(Math.max(0, flat.length - 1));
      }
    },
    [activeIdx, flat, runCommand]
  );

  // Scroll the active row into view.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIdx}"]`
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-start justify-center pt-[12vh] p-4"
      style={{
        background: "rgba(8, 12, 16, 0.62)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        animation: "schedulerPaletteFadeIn 120ms ease-out",
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Command palette"
        className="w-full max-w-2xl flex flex-col overflow-hidden"
        style={{
          background: "var(--bg-panel)",
          border: "1px solid var(--border-default)",
          borderRadius: 14,
          boxShadow:
            "0 24px 64px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.04)",
          maxHeight: "70vh",
          animation: "schedulerPaletteSlideIn 140ms cubic-bezier(.2,.7,.3,1)",
        }}
      >
        {/* Search input */}
        <div
          className="flex items-center gap-3 px-4 py-3"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <Search className="h-4 w-4" style={{ color: "var(--text-tertiary)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={handleInputKey}
            placeholder="Type a command or search… (try 'recalc', 'today', 'export')"
            className="flex-1 bg-transparent border-none outline-none text-sm"
            style={{
              color: "var(--text-primary)",
              fontFamily: "var(--font-display)",
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear"
              style={{
                background: "transparent",
                border: "none",
                color: "var(--text-tertiary)",
                cursor: "pointer",
                padding: 2,
              }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <span
            className="text-[10.5px] px-1.5 py-0.5 rounded"
            style={{
              color: "var(--text-tertiary)",
              border: "1px solid var(--border-subtle)",
              fontFamily: "var(--font-display)",
            }}
          >
            Esc
          </span>
        </div>

        {/* Results */}
        <div ref={listRef} className="flex-1 overflow-y-auto py-1">
          {flat.length === 0 ? (
            <div
              className="px-4 py-10 text-center text-sm"
              style={{ color: "var(--text-tertiary)" }}
            >
              No commands match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            (() => {
              let runningIdx = 0;
              return filtered.map((section, sIdx) => (
                <div key={sIdx}>
                  {section.sectionLabel && section.items.length > 0 && (
                    <div
                      className="px-4 pt-2 pb-1 text-[10px] uppercase tracking-wide font-semibold"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {section.sectionLabel}
                    </div>
                  )}
                  {section.items.map((cmd) => {
                    const idx = runningIdx++;
                    const isActive = idx === activeIdx;
                    return (
                      <button
                        key={cmd.id}
                        type="button"
                        data-palette-idx={idx}
                        onMouseEnter={() => setActiveIdx(idx)}
                        onClick={() => runCommand(cmd)}
                        disabled={cmd.disabled}
                        className="w-full flex items-center gap-3 px-4 py-2 text-left transition-colors"
                        style={{
                          background: isActive
                            ? "rgba(45,189,182,0.10)"
                            : "transparent",
                          border: "none",
                          borderLeft: isActive
                            ? "2px solid var(--brand-teal)"
                            : "2px solid transparent",
                          color: cmd.disabled
                            ? "var(--text-disabled)"
                            : "var(--text-primary)",
                          cursor: cmd.disabled ? "not-allowed" : "pointer",
                          fontFamily: "var(--font-display)",
                          opacity: cmd.disabled ? 0.5 : 1,
                        }}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">
                            {cmd.title}
                          </div>
                          {cmd.hint && (
                            <div
                              className="text-[11px] mt-0.5 truncate"
                              style={{ color: "var(--text-tertiary)" }}
                            >
                              {cmd.hint}
                            </div>
                          )}
                        </div>
                        <span
                          className="text-[10.5px] px-1.5 py-0.5 rounded shrink-0"
                          style={{
                            color: "var(--text-tertiary)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          {cmd.category}
                        </span>
                        {cmd.shortcut && (
                          <span
                            className="text-[10.5px] px-1.5 py-0.5 rounded shrink-0 ml-1"
                            style={{
                              color: "var(--text-tertiary)",
                              border: "1px solid var(--border-subtle)",
                              fontFamily: "var(--font-display)",
                            }}
                          >
                            {cmd.shortcut}
                          </span>
                        )}
                        {isActive && (
                          <ArrowRight
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: "var(--brand-teal)" }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              ));
            })()
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between px-4 py-2 text-[10.5px]"
          style={{
            borderTop: "1px solid var(--border-subtle)",
            color: "var(--text-tertiary)",
            background: "var(--bg-sidebar)",
            fontFamily: "var(--font-display)",
          }}
        >
          <div className="flex items-center gap-3">
            <span><strong>↑↓</strong> navigate</span>
            <span><strong>Enter</strong> run</span>
            <span><strong>Esc</strong> close</span>
          </div>
          <span>{flat.length} {flat.length === 1 ? "command" : "commands"}</span>
        </div>
      </div>
    </div>
  );
}

function groupByCategory(commands: PaletteCommand[]) {
  const map = new Map<string, PaletteCommand[]>();
  for (const c of commands) {
    const list = map.get(c.category) ?? [];
    list.push(c);
    map.set(c.category, list);
  }
  return Array.from(map.entries()).map(([sectionLabel, items]) => ({
    sectionLabel,
    items,
  }));
}
