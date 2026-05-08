"use client";

// Schedule's task ↔ public.documents linker.
// Mounted in the scheduling toolbar; enabled when a task is selected.
//
// Backend lives at:
//   GET    /api/v1/projects/:projectId/documents
//   GET    /api/v1/projects/:projectId/documents/:documentId/download
//   GET    /api/v1/projects/:projectId/tasks/:taskUid/documents
//   POST   /api/v1/projects/:projectId/tasks/:taskUid/documents
//   DELETE /api/v1/projects/:projectId/tasks/:taskUid/documents/:documentId

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Paperclip,
  X,
  Search,
  Loader2,
  FileText,
  Trash2,
  ExternalLink,
} from "lucide-react";
import api from "@/lib/api-client";

interface ProjectDoc {
  id: string;
  name: string;
  original_name: string | null;
  mime_type: string | null;
  file_size: number | null;
  page_count: number | null;
  status: string | null;
  document_type: string | null;
  created_at: string;
}

interface AttachedDoc extends ProjectDoc {
  link_id: string;
  document_id: string;
  attached_by: string;
  attached_at: string;
}

interface PresignResponse {
  id: string;
  name: string;
  mime_type: string | null;
  url: string;
  expires_in_seconds: number;
}

interface ApiEnvelope<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
  message?: string;
}

interface Props {
  projectId: string;
  taskUid: string | null;
  taskName?: string;
  /** Optional className override for the trigger button (toolbar styling). */
  className?: string;
}

function formatBytes(n: number | null): string {
  if (!n) return "";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

function unwrap<T>(resData: ApiEnvelope<T>): T {
  if (resData.error) throw new Error(resData.error.message);
  if (resData.data == null) throw new Error("Empty response");
  return resData.data;
}

export function TaskDocumentsButton({
  projectId,
  taskUid,
  taskName,
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const enabled = !!taskUid;

  const refreshCount = useCallback(async () => {
    if (!taskUid) {
      setCount(null);
      return;
    }
    try {
      const res = await api.get<ApiEnvelope<AttachedDoc[]>>(
        `/api/v1/projects/${projectId}/tasks/${taskUid}/documents`
      );
      const data = unwrap(res.data);
      setCount(data.length);
    } catch {
      setCount(null);
    }
  }, [projectId, taskUid]);

  useEffect(() => {
    void refreshCount();
  }, [refreshCount]);

  return (
    <>
      <button
        type="button"
        disabled={!enabled}
        onClick={() => setOpen(true)}
        title={
          enabled
            ? `Linked documents${count != null ? ` (${count})` : ""}`
            : "Select a task to manage its documents"
        }
        className={
          className ??
          "scheduler-toolbar-btn relative disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        <Paperclip className="h-3.5 w-3.5" />
        <span>Documents{count != null && count > 0 ? ` (${count})` : ""}</span>
      </button>
      {open && enabled && taskUid && (
        <DocumentsModal
          projectId={projectId}
          taskUid={taskUid}
          taskName={taskName}
          onClose={() => {
            setOpen(false);
            void refreshCount();
          }}
        />
      )}
    </>
  );
}

function DocumentsModal({
  projectId,
  taskUid,
  taskName,
  onClose,
}: {
  projectId: string;
  taskUid: string;
  taskName?: string;
  onClose: () => void;
}) {
  const [attached, setAttached] = useState<AttachedDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ApiEnvelope<AttachedDoc[]>>(
        `/api/v1/projects/${projectId}/tasks/${taskUid}/documents`
      );
      setAttached(unwrap(res.data));
    } catch (e) {
      setError((e as Error).message || "Failed to load attached documents");
    } finally {
      setLoading(false);
    }
  }, [projectId, taskUid]);

  useEffect(() => {
    void load();
  }, [load]);

  async function detach(doc: AttachedDoc) {
    setBusyId(doc.document_id);
    try {
      await api.delete(
        `/api/v1/projects/${projectId}/tasks/${taskUid}/documents/${doc.document_id}`
      );
      setAttached((rows) =>
        rows.filter((r) => r.document_id !== doc.document_id)
      );
    } catch (e) {
      setError((e as Error).message || "Failed to detach");
    } finally {
      setBusyId(null);
    }
  }

  async function downloadDoc(doc: AttachedDoc) {
    setBusyId(doc.document_id);
    try {
      const res = await api.get<ApiEnvelope<PresignResponse>>(
        `/api/v1/projects/${projectId}/documents/${doc.document_id}/download`
      );
      const data = unwrap(res.data);
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError((e as Error).message || "Failed to get download URL");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/55 px-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-large,10px)] shadow-2xl"
        style={{
          background: "var(--bg-panel)",
          border: "1px solid var(--border-default)",
          color: "var(--text-primary)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-3 px-5 py-4"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">
              Linked documents
            </h2>
            {taskName && (
              <p
                className="mt-0.5 truncate text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                {taskName}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 transition-colors hover:opacity-80"
            style={{ color: "var(--text-secondary)" }}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div
              className="mb-3 rounded px-3 py-2 text-xs"
              style={{
                background: "rgba(245, 101, 101, 0.12)",
                border: "1px solid rgba(245, 101, 101, 0.35)",
                color: "#FCA5A5",
              }}
            >
              {error}
            </div>
          )}

          {loading ? (
            <div
              className="flex items-center justify-center py-8"
              style={{ color: "var(--text-secondary)" }}
            >
              <Loader2 size={16} className="animate-spin" />
            </div>
          ) : attached.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
              <FileText
                size={28}
                className="mb-3 text-brand-primary/30"
                strokeWidth={1.25}
              />
              <p
                className="text-sm font-medium"
                style={{ color: "var(--text-primary)" }}
              >
                No documents linked
              </p>
              <p
                className="mt-1 max-w-[260px] text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                Attach a document already uploaded for this project.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {attached.map((doc) => (
                <li
                  key={doc.link_id}
                  className="flex items-center gap-3 rounded-lg px-3 py-2.5"
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <FileText size={14} className="shrink-0 text-brand-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">
                      {doc.name}
                    </p>
                    <p
                      className="mt-0.5 text-[11px]"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {[
                        doc.mime_type,
                        formatBytes(doc.file_size),
                        doc.page_count ? `${doc.page_count} pp` : null,
                        doc.status,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <button
                    onClick={() => downloadDoc(doc)}
                    disabled={busyId === doc.document_id}
                    className="rounded-md p-1.5 transition-colors hover:opacity-80 disabled:opacity-40"
                    style={{ color: "var(--text-secondary)" }}
                    title="Open document"
                  >
                    {busyId === doc.document_id ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ExternalLink size={13} />
                    )}
                  </button>
                  <button
                    onClick={() => detach(doc)}
                    disabled={busyId === doc.document_id}
                    className="rounded-md p-1.5 transition-colors hover:bg-red-500/10 disabled:opacity-40"
                    style={{ color: "#F56565" }}
                    title="Unlink from this task"
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          className="flex shrink-0 items-center justify-between gap-3 px-5 py-3"
          style={{
            borderTop: "1px solid var(--border-subtle)",
            background: "var(--bg-sidebar)",
          }}
        >
          <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            Documents come from the project's uploads in the main app.
          </p>
          <button
            onClick={() => setPickerOpen(true)}
            className="rounded-md px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
            style={{
              background: "var(--brand-teal, #2DBDB6)",
              color: "white",
            }}
          >
            Attach document
          </button>
        </div>
      </div>

      {pickerOpen && (
        <DocumentPicker
          projectId={projectId}
          excludeIds={new Set(attached.map((a) => a.document_id))}
          onClose={() => setPickerOpen(false)}
          onPick={async (doc) => {
            try {
              await api.post(
                `/api/v1/projects/${projectId}/tasks/${taskUid}/documents`,
                { document_id: doc.id }
              );
              setPickerOpen(false);
              void load();
            } catch (e) {
              setError((e as Error).message || "Failed to attach");
            }
          }}
        />
      )}
    </div>
  );
}

function DocumentPicker({
  projectId,
  excludeIds,
  onClose,
  onPick,
}: {
  projectId: string;
  excludeIds: Set<string>;
  onClose: () => void;
  onPick: (doc: ProjectDoc) => void | Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [docs, setDocs] = useState<ProjectDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      setError(null);
      const url = query.trim()
        ? `/api/v1/projects/${projectId}/documents?q=${encodeURIComponent(query.trim())}`
        : `/api/v1/projects/${projectId}/documents`;
      api
        .get<ApiEnvelope<ProjectDoc[]>>(url)
        .then((res) => {
          if (cancelled) return;
          setDocs(unwrap(res.data));
        })
        .catch((e) => {
          if (cancelled) return;
          setError((e as Error).message || "Failed to load");
        })
        .finally(() => {
          if (cancelled) return;
          setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [projectId, query]);

  const filtered = useMemo(
    () => docs.filter((d) => !excludeIds.has(d.id)),
    [docs, excludeIds]
  );

  return (
    <div
      className="fixed inset-0 z-[310] flex items-center justify-center bg-black/55 px-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-large,10px)] shadow-2xl"
        style={{
          background: "var(--bg-panel)",
          border: "1px solid var(--border-default)",
          color: "var(--text-primary)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center gap-2 px-4 py-3"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <Search
            size={14}
            className="shrink-0"
            style={{ color: "var(--text-secondary)" }}
          />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documents in this project…"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:opacity-60"
            style={{ color: "var(--text-primary)" }}
          />
          <button
            onClick={onClose}
            className="rounded-md p-1 hover:opacity-80"
            style={{ color: "var(--text-secondary)" }}
            aria-label="Close picker"
          >
            <X size={14} />
          </button>
        </div>

        <div className="min-h-[160px] flex-1 overflow-y-auto">
          {error && (
            <div
              className="m-3 rounded px-3 py-2 text-xs"
              style={{
                background: "rgba(245, 101, 101, 0.12)",
                border: "1px solid rgba(245, 101, 101, 0.35)",
                color: "#FCA5A5",
              }}
            >
              {error}
            </div>
          )}
          {loading ? (
            <div
              className="flex items-center justify-center py-8"
              style={{ color: "var(--text-secondary)" }}
            >
              <Loader2 size={16} className="animate-spin" />
            </div>
          ) : filtered.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center px-4 py-8 text-center"
              style={{ color: "var(--text-secondary)" }}
            >
              <FileText
                size={28}
                className="mb-3 text-brand-primary/30"
                strokeWidth={1.25}
              />
              <p
                className="text-sm font-medium"
                style={{ color: "var(--text-primary)" }}
              >
                {query.trim() ? "No documents match" : "No documents available"}
              </p>
              <p className="mt-1 max-w-[260px] text-xs">
                {query.trim()
                  ? "Try a different search."
                  : "Upload documents in the main Structum app first."}
              </p>
            </div>
          ) : (
            <ul style={{ borderColor: "var(--border-subtle)" }}>
              {filtered.map((doc) => (
                <li
                  key={doc.id}
                  style={{ borderTop: "1px solid var(--border-subtle)" }}
                >
                  <button
                    onClick={() => void onPick(doc)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:opacity-90"
                    style={{ color: "var(--text-primary)" }}
                    onMouseEnter={(e) =>
                      (e.currentTarget.style.background = "var(--bg-hover)")
                    }
                    onMouseLeave={(e) =>
                      (e.currentTarget.style.background = "transparent")
                    }
                  >
                    <FileText size={14} className="shrink-0 text-brand-primary" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium">
                        {doc.name}
                      </p>
                      <p
                        className="mt-0.5 text-[11px]"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {[
                          doc.mime_type,
                          formatBytes(doc.file_size),
                          doc.page_count ? `${doc.page_count} pp` : null,
                          doc.status,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div
          className="shrink-0 px-4 py-2 text-[11px]"
          style={{
            borderTop: "1px solid var(--border-subtle)",
            background: "var(--bg-sidebar)",
            color: "var(--text-secondary)",
          }}
        >
          {filtered.length} {filtered.length === 1 ? "document" : "documents"}
        </div>
      </div>
    </div>
  );
}
