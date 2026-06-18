"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Loader2, Pencil, Plus, ChevronRight, X, Trash2 } from "lucide-react";
import api from "@/lib/api-client";
import { ThemeToggle } from "@/components/ThemeToggle";

interface Project {
  id: string;
  name: string;
  status?: string;
  location?: string | null;
}

interface Envelope<T> {
  data: T;
  error: { message: string } | null;
  message: string;
}

function ProjectPicker() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [savingRename, setSavingRename] = useState(false);
  const renameRef = useRef<HTMLInputElement>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<Envelope<Project[]>>("/api/v1/projects");
      setProjects(res.data?.data ?? []);
    } catch {
      // 401 → api-client redirects to login. Other errors leave an empty list.
    } finally {
      setLoading(false);
    }
  }, []);

  // Platform deep-link: /?projectId=<uuid> jumps straight into that project.
  useEffect(() => {
    const fromQuery = searchParams.get("projectId");
    if (fromQuery) {
      router.replace(`/schedule/${fromQuery}`);
      return;
    }
    void load();
  }, [searchParams, router, load]);

  // Drop selected ids that no longer exist after a reload.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(projects.map((p) => p.id));
      const next = new Set<string>();
      let changed = false;
      for (const id of prev) (live.has(id) ? next.add(id) : (changed = true));
      return changed ? next : prev;
    });
  }, [projects]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const res = await api.post<Envelope<Project>>("/api/v1/projects", { name });
      const created = res.data?.data;
      setNewName("");
      setCreating(false);
      if (created?.id) {
        router.push(`/schedule/${created.id}`);
        return;
      }
      await load();
    } catch {
      /* ignore */
    } finally {
      setBusy(false);
    }
  }

  function startRename(p: Project) {
    setRenamingId(p.id);
    setRenameDraft(p.name);
    setTimeout(() => renameRef.current?.select(), 0);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameDraft("");
  }

  async function saveRename(id: string) {
    const name = renameDraft.trim();
    if (!name) return;
    const current = projects.find((p) => p.id === id);
    if (current && name === current.name) {
      cancelRename();
      return;
    }
    setSavingRename(true);
    const prev = projects;
    setProjects((list) => list.map((p) => (p.id === id ? { ...p, name } : p)));
    try {
      await api.patch(`/api/v1/projects/${id}`, { name });
      cancelRename();
    } catch {
      setProjects(prev); // revert on failure
    } finally {
      setSavingRename(false);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  async function executeBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setConfirmBulk(false);
    setDeleting(true);
    // Optimistic: drop them from the list immediately.
    const prev = projects;
    setProjects((list) => list.filter((p) => !selectedIds.has(p.id)));
    try {
      await Promise.all(ids.map((id) => api.delete(`/api/v1/projects/${id}`).catch(() => null)));
      setSelectedIds(new Set());
      await load();
    } catch {
      setProjects(prev);
    } finally {
      setDeleting(false);
    }
  }

  const selectedCount = selectedIds.size;

  return (
    <div className="scheduler-shell flex min-h-screen flex-col">
      {/* Header */}
      <header className="scheduler-header flex h-16 shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/sc-logo.png" alt="Structum" className="h-9 w-auto object-contain" style={{ display: "block" }} />
          <span className="text-[13px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Structum Scheduling
          </span>
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        {/* Heading + actions */}
        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text-bright)" }}>
              Projects
            </h1>
            <p className="mt-1 text-sm" style={{ color: "var(--text-tertiary)" }}>
              Select a project to open its schedules, or create a new one.
            </p>
          </div>

          {!creating && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setConfirmBulk(true)}
                    disabled={deleting}
                    className="flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-semibold disabled:opacity-50"
                    style={{ background: "rgba(245,101,101,0.10)", color: "var(--color-error)", border: "1px solid rgba(245,101,101,0.32)" }}
                  >
                    {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    Delete ({selectedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="flex h-9 items-center rounded-lg px-3 text-sm font-medium"
                    style={{ background: "var(--bg-panel)", color: "var(--text-secondary)", border: "1px solid var(--border-default)" }}
                  >
                    Clear
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => { setCreating(true); setNewName(""); }}
                className="flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-semibold"
                style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
              >
                <Plus className="h-3.5 w-3.5" />
                New Project
              </button>
            </div>
          )}
        </div>

        {/* Create form */}
        {creating && (
          <form
            onSubmit={handleCreate}
            className="mb-6 flex flex-wrap items-end gap-3 rounded-xl p-5"
            style={{ background: "var(--bg-panel)", border: "1px solid var(--border-default)" }}
          >
            <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-tertiary)" }}>
                Project name
              </label>
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Downtown Tower"
                maxLength={200}
                className="h-9 rounded-lg px-3 text-sm outline-none"
                style={{ background: "var(--bg-input)", border: "1px solid var(--border-default)", color: "var(--text-primary)" }}
              />
            </div>
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="flex h-9 items-center gap-2 rounded-lg px-5 text-sm font-semibold disabled:opacity-50"
              style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="flex h-9 items-center rounded-lg px-3 text-sm font-medium"
              style={{ background: "var(--bg-input)", color: "var(--text-primary)", border: "1px solid var(--border-default)" }}
            >
              Cancel
            </button>
          </form>
        )}

        {/* States */}
        {loading ? (
          <div className="flex min-h-[240px] items-center justify-center gap-3 rounded-xl"
            style={{ background: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}>
            <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--brand-teal)" }} />
            <span className="text-sm" style={{ color: "var(--text-secondary)" }}>Loading projects…</span>
          </div>
        ) : projects.length === 0 ? (
          <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-xl text-center"
            style={{ background: "var(--bg-panel)", border: "1px dashed var(--border-default)" }}>
            <div className="text-sm font-semibold" style={{ color: "var(--text-secondary)" }}>No projects yet</div>
            <button
              type="button"
              onClick={() => { setCreating(true); setNewName(""); }}
              className="flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-semibold"
              style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
            >
              <Plus className="h-3.5 w-3.5" /> Create your first project
            </button>
          </div>
        ) : (
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))" }}>
            {projects.map((p) => {
              const isSelected = selectedIds.has(p.id);
              const isRenaming = renamingId === p.id;
              return (
                <article
                  key={p.id}
                  className="relative flex flex-col gap-4 rounded-xl p-5 transition-all"
                  style={{
                    background: isSelected ? "rgba(45,189,182,0.08)" : "var(--schedule-card-bg, var(--bg-sidebar))",
                    border: `1px solid ${isSelected ? "var(--brand-teal)" : "var(--border-default)"}`,
                  }}
                >
                  <div className="flex items-start gap-3">
                    {/* Selection checkbox */}
                    <button
                      type="button"
                      onClick={() => toggleSelect(p.id)}
                      aria-pressed={isSelected}
                      title={isSelected ? "Deselect" : "Select for bulk delete"}
                      className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded"
                      style={{
                        background: isSelected ? "var(--brand-teal)" : "var(--bg-input)",
                        border: `1.5px solid ${isSelected ? "var(--brand-teal)" : "var(--border-strong)"}`,
                      }}
                    >
                      {isSelected && <Check className="h-3 w-3" style={{ color: "#0A1A1A" }} strokeWidth={3} />}
                    </button>

                    {/* Name or rename input */}
                    {isRenaming ? (
                      <input
                        ref={renameRef}
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveRename(p.id);
                          if (e.key === "Escape") cancelRename();
                        }}
                        maxLength={200}
                        className="min-w-0 flex-1 rounded border px-2 py-1 text-[15px] font-semibold outline-none"
                        style={{ background: "var(--bg-input)", borderColor: "var(--brand-teal)", color: "var(--text-primary)" }}
                        autoFocus
                      />
                    ) : (
                      <div className="min-w-0 flex-1 truncate text-[15px] font-semibold" style={{ color: "var(--text-bright)" }}>
                        {p.name}
                      </div>
                    )}

                    {/* Rename pencil (hidden while renaming) */}
                    {!isRenaming && (
                      <button
                        type="button"
                        onClick={() => startRename(p)}
                        title="Rename project"
                        className="rounded-md p-1.5"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Save / Cancel shown BELOW the field while renaming */}
                  {isRenaming && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => saveRename(p.id)}
                        disabled={savingRename || !renameDraft.trim()}
                        className="flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
                        style={{ background: "var(--brand-teal)", color: "#0A1A1A" }}
                      >
                        {savingRename ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" strokeWidth={3} />}
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={cancelRename}
                        className="flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
                        style={{ background: "var(--bg-input)", color: "var(--text-primary)", border: "1px solid var(--border-default)" }}
                      >
                        <X className="h-3 w-3" /> Cancel
                      </button>
                    </div>
                  )}

                  {/* Open */}
                  {!isRenaming && (
                    <button
                      type="button"
                      onClick={() => router.push(`/schedule/${p.id}`)}
                      className="flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-semibold"
                      style={{ background: "rgba(45,189,182,0.10)", color: "var(--brand-teal)", border: "1px solid rgba(45,189,182,0.20)" }}
                    >
                      Open Schedules
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Bulk delete confirm */}
      {confirmBulk && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.60)", backdropFilter: "blur(4px)" }}
          onClick={() => setConfirmBulk(false)}
        >
          <div
            className="w-full max-w-md rounded-xl p-6"
            style={{ background: "var(--bg-panel)", border: "1px solid var(--border-default)", boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                style={{ background: "rgba(245,101,101,0.12)", border: "1px solid rgba(245,101,101,0.20)" }}>
                <Trash2 className="h-5 w-5" style={{ color: "var(--color-error)" }} />
              </div>
              <div>
                <div className="text-sm font-semibold" style={{ color: "var(--text-bright)" }}>
                  Delete {selectedCount} project{selectedCount === 1 ? "" : "s"}
                </div>
                <div className="mt-0.5 text-xs" style={{ color: "var(--text-tertiary)" }}>
                  They’ll be removed from this list. Schedules inside are not deleted.
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmBulk(false)}
                className="h-9 rounded-lg px-4 text-sm font-medium"
                style={{ background: "var(--bg-input)", color: "var(--text-primary)", border: "1px solid var(--border-default)" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeBulkDelete()}
                className="h-9 rounded-lg px-4 text-sm font-semibold"
                style={{ background: "var(--color-error)", color: "var(--danger-solid-fg, #fff)" }}
              >
                Delete {selectedCount}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center" style={{ background: "var(--bg-editor, #1E1E22)" }}>
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--brand-teal, #2DBDB6)" }} />
        </div>
      }
    >
      <ProjectPicker />
    </Suspense>
  );
}
