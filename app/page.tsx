"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Plus,
  Trash2,
  ChevronRight,
  FolderOpen,
  Loader2,
  X,
  Check,
} from "lucide-react";
import { DEFAULT_PROJECT_ID } from "@/lib/constants";
import { ThemeToggle } from "@/components/ThemeToggle";

interface Project {
  id: string;
  name: string;
  createdAt: string;
}

const STORAGE_KEY = "structum-projects-v1";

function loadProjects(): Project[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: Project[] = JSON.parse(raw);
      // Ensure default project is always present
      if (!parsed.find((p) => p.id === DEFAULT_PROJECT_ID)) {
        parsed.unshift({
          id: DEFAULT_PROJECT_ID,
          name: "Default Project",
          createdAt: new Date().toISOString(),
        });
      }
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return [
    {
      id: DEFAULT_PROJECT_ID,
      name: "Default Project",
      createdAt: new Date().toISOString(),
    },
  ];
}

function saveProjects(projects: Project[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  } catch {
    /* ignore */
  }
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

export default function HomePage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setProjects(loadProjects());
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  function handleCreate() {
    const name = newName.trim();
    if (!name) return;
    const project: Project = {
      id: crypto.randomUUID(),
      name,
      createdAt: new Date().toISOString(),
    };
    const updated = [...projects, project];
    setProjects(updated);
    saveProjects(updated);
    setNewName("");
    setCreating(false);
  }

  function handleDelete(id: string) {
    const updated = projects.filter((p) => p.id !== id);
    setProjects(updated);
    saveProjects(updated);
    setDeleteConfirm(null);
  }

  if (!loaded) {
    return (
      <div
        className="flex min-h-screen items-center justify-center"
        style={{ background: "var(--bg-editor)" }}
      >
        <Loader2
          className="h-6 w-6 animate-spin"
          style={{ color: "var(--brand-teal)" }}
        />
      </div>
    );
  }

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: "var(--bg-editor)", color: "var(--text-primary)" }}
    >
      {/* ── Top bar ── */}
      <header
        className="flex h-16 shrink-0 items-center justify-between px-6"
        style={{
          borderBottom: "1px solid var(--border-default)",
          background: "var(--bg-titlebar)",
        }}
      >
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/sc-logo.png"
            alt="Structum"
            style={{ height: 36, width: "auto", objectFit: "contain", display: "block" }}
          />
          <span
            className="text-[13px] font-semibold tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            Structum Scheduling
          </span>
        </div>
        <ThemeToggle />
      </header>

      {/* ── Main ── */}
      <main className="flex flex-1 flex-col items-center px-4 py-16">
        {/* Hero: logo + title + subtitle */}
        <div className="flex flex-col items-center gap-5 mb-14">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/sc-logo.png"
            alt="Structum"
            style={{ height: 72, width: "auto", objectFit: "contain", display: "block" }}
          />
          <div className="text-center">
            <h1
              style={{
                fontSize: 30,
                fontWeight: 800,
                letterSpacing: "-0.03em",
                color: "var(--text-bright)",
                fontFamily: "var(--font-geist-sans, sans-serif)",
              }}
            >
              Structum Scheduling
            </h1>
            <p
              style={{
                marginTop: 6,
                fontSize: 14,
                color: "var(--text-tertiary)",
              }}
            >
              {projects.length} project{projects.length !== 1 ? "s" : ""} ·
              Select a project to open its schedules
            </p>
          </div>
        </div>

        {/* ── Project cards ── */}
        <div
          style={{
            width: "100%",
            maxWidth: 560,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {projects.map((project) => (
            <div
              key={project.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "14px 16px",
                background: "var(--bg-panel)",
                border: "1px solid var(--border-default)",
                borderRadius: 10,
                cursor: "pointer",
                transition: "border-color 120ms ease, box-shadow 120ms ease",
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLDivElement).style.borderColor =
                  "var(--brand-teal)";
                (e.currentTarget as HTMLDivElement).style.boxShadow =
                  "0 0 0 3px rgba(45,189,182,0.12)";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLDivElement).style.borderColor =
                  "var(--border-default)";
                (e.currentTarget as HTMLDivElement).style.boxShadow = "none";
              }}
              onClick={() => router.push(`/schedule/${project.id}`)}
            >
              {/* Icon */}
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 8,
                  background: "rgba(45,189,182,0.12)",
                  border: "1px solid rgba(45,189,182,0.22)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <FolderOpen
                  className="h-4 w-4"
                  style={{ color: "var(--brand-teal)" }}
                />
              </div>

              {/* Info */}
              <div className="flex flex-1 flex-col min-w-0">
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: "var(--text-bright)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {project.name}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    marginTop: 1,
                    fontFamily: "var(--font-geist-mono, monospace)",
                  }}
                >
                  {project.id.slice(0, 8)}… · Created {formatDate(project.createdAt)}
                </span>
              </div>

              {/* Delete button (not for default project) */}
              {project.id !== DEFAULT_PROJECT_ID &&
                deleteConfirm !== project.id && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteConfirm(project.id);
                    }}
                    style={{
                      padding: "5px",
                      borderRadius: 6,
                      border: "1px solid transparent",
                      background: "transparent",
                      color: "var(--text-tertiary)",
                      cursor: "pointer",
                      flexShrink: 0,
                      transition: "color 80ms ease, background 80ms ease",
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.color =
                        "#FCA5A5";
                      (e.currentTarget as HTMLButtonElement).style.background =
                        "rgba(248,113,113,0.10)";
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.color =
                        "var(--text-tertiary)";
                      (e.currentTarget as HTMLButtonElement).style.background =
                        "transparent";
                    }}
                    title="Delete project"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}

              {/* Delete confirm */}
              {deleteConfirm === project.id && (
                <div
                  className="flex items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span
                    style={{ fontSize: 11, color: "var(--text-tertiary)" }}
                  >
                    Delete?
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(project.id);
                    }}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 5,
                      border: "1px solid rgba(248,113,113,0.40)",
                      background: "rgba(248,113,113,0.12)",
                      color: "#FCA5A5",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteConfirm(null);
                    }}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 5,
                      border: "1px solid var(--border-subtle)",
                      background: "transparent",
                      color: "var(--text-tertiary)",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {/* Arrow */}
              <ChevronRight
                className="h-4 w-4 shrink-0"
                style={{ color: "var(--text-tertiary)" }}
              />
            </div>
          ))}

          {/* ── Create new project ── */}
          {creating ? (
            <div
              style={{
                padding: "12px 16px",
                background: "var(--bg-panel)",
                border: "1px solid var(--brand-teal)",
                borderRadius: 10,
                display: "flex",
                alignItems: "center",
                gap: 10,
                boxShadow: "0 0 0 3px rgba(45,189,182,0.12)",
              }}
            >
              <input
                ref={inputRef}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreate();
                  if (e.key === "Escape") {
                    setCreating(false);
                    setNewName("");
                  }
                }}
                placeholder="Project name…"
                style={{
                  flex: 1,
                  background: "transparent",
                  border: "none",
                  outline: "none",
                  fontSize: 14,
                  color: "var(--text-bright)",
                  fontFamily: "inherit",
                }}
              />
              <button
                type="button"
                onClick={handleCreate}
                disabled={!newName.trim()}
                style={{
                  padding: "5px 12px",
                  borderRadius: 6,
                  border: "none",
                  background: "var(--brand-teal)",
                  color: "#0A1A1A",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: newName.trim() ? "pointer" : "not-allowed",
                  opacity: newName.trim() ? 1 : 0.5,
                }}
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setNewName("");
                }}
                style={{
                  padding: "5px 8px",
                  borderRadius: 6,
                  border: "1px solid var(--border-subtle)",
                  background: "transparent",
                  color: "var(--text-tertiary)",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                padding: "12px 16px",
                background: "transparent",
                border: "1px dashed var(--border-default)",
                borderRadius: 10,
                color: "var(--text-tertiary)",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                transition: "border-color 120ms ease, color 120ms ease",
                width: "100%",
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLButtonElement).style.borderColor =
                  "var(--brand-teal)";
                (e.currentTarget as HTMLButtonElement).style.color =
                  "var(--brand-teal)";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLButtonElement).style.borderColor =
                  "var(--border-default)";
                (e.currentTarget as HTMLButtonElement).style.color =
                  "var(--text-tertiary)";
              }}
            >
              <Plus className="h-4 w-4" />
              New Project
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
