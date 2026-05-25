"use client";

/**
 * EmptyState — reusable component for "nothing here yet" surfaces.
 *
 * Replaces flat one-liner text with: a tasteful inline SVG
 * illustration, a heading, a one-line description, and an optional
 * primary CTA. Keeps the codebase free of image asset management
 * (SVG inline = no broken paths, no extra HTTP request, themes
 * via currentColor).
 *
 * Variants pick the illustration. Add new variants as the product
 * grows; they're cheap to author.
 */

import React from "react";

export type EmptyStateVariant =
  | "schedules"
  | "templates"
  | "tasks"
  | "baseline"
  | "search";

interface Props {
  variant: EmptyStateVariant;
  title: string;
  description?: string;
  action?: {
    label: string;
    icon?: React.ReactNode;
    onClick: () => void;
  };
  /** Optional secondary text-only action (e.g. "Learn more"). */
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
  /** Tighten padding when used inside a narrow panel. */
  compact?: boolean;
}

export function EmptyState({
  variant,
  title,
  description,
  action,
  secondaryAction,
  compact,
}: Props) {
  return (
    <div
      className="flex flex-col items-center justify-center text-center"
      style={{
        padding: compact ? "32px 20px" : "56px 24px",
        background: "var(--bg-panel)",
        border: "1px dashed var(--border-default)",
        borderRadius: 14,
        minHeight: compact ? 220 : 320,
      }}
    >
      <div
        className="mb-5"
        style={{
          width: compact ? 84 : 112,
          height: compact ? 84 : 112,
          color: "var(--brand-teal)",
          opacity: 0.92,
        }}
      >
        <Illustration variant={variant} />
      </div>

      <h3
        className="font-semibold mb-1.5"
        style={{
          fontSize: compact ? 14 : 16,
          color: "var(--text-primary)",
          fontFamily: "var(--font-display)",
          letterSpacing: "-0.01em",
        }}
      >
        {title}
      </h3>

      {description && (
        <p
          className="mb-5 max-w-sm"
          style={{
            fontSize: compact ? 12 : 13,
            color: "var(--text-tertiary)",
            lineHeight: 1.5,
          }}
        >
          {description}
        </p>
      )}

      <div className="flex items-center gap-3">
        {action && (
          <button
            type="button"
            onClick={action.onClick}
            className="flex items-center gap-2 rounded-lg px-4 h-9 text-sm font-semibold transition-all"
            style={{
              background: "var(--brand-teal)",
              color: "#0A1A1A",
              border: "none",
              cursor: "pointer",
              fontFamily: "var(--font-display)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background =
                "var(--brand-teal-hover, var(--brand-teal))";
              e.currentTarget.style.transform = "translateY(-1px)";
              e.currentTarget.style.boxShadow =
                "0 6px 18px rgba(45,189,182,0.30)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "var(--brand-teal)";
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "none";
            }}
          >
            {action.icon}
            {action.label}
          </button>
        )}
        {secondaryAction && (
          <button
            type="button"
            onClick={secondaryAction.onClick}
            className="text-sm font-medium transition-colors"
            style={{
              color: "var(--text-secondary)",
              background: "transparent",
              border: "none",
              cursor: "pointer",
              textDecoration: "underline",
              textUnderlineOffset: 3,
              fontFamily: "var(--font-display)",
            }}
          >
            {secondaryAction.label}
          </button>
        )}
      </div>
    </div>
  );
}

function Illustration({ variant }: { variant: EmptyStateVariant }) {
  switch (variant) {
    case "schedules":
      return <SchedulesArt />;
    case "templates":
      return <TemplatesArt />;
    case "tasks":
      return <TasksArt />;
    case "baseline":
      return <BaselineArt />;
    case "search":
      return <SearchArt />;
  }
}

/* ── Illustrations ──────────────────────────────────────────────
   Inline SVGs using currentColor so they tint to the brand teal
   inherited from the wrapper. Each is hand-tuned to read at
   ~112px and stay crisp at ~84px (compact mode). Subtle, not
   cartoon-ish — matches a professional construction product. */

function SchedulesArt() {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      width="100%"
      height="100%"
    >
      <rect
        x="14" y="22" width="92" height="80" rx="8"
        stroke="currentColor" strokeWidth="2.5" fill="currentColor" fillOpacity="0.06"
      />
      <line x1="14" y1="40" x2="106" y2="40" stroke="currentColor" strokeWidth="2.5" />
      <rect x="22" y="14" width="4" height="14" rx="2" fill="currentColor" />
      <rect x="94" y="14" width="4" height="14" rx="2" fill="currentColor" />
      <rect x="26" y="50" width="36" height="6" rx="3" fill="currentColor" opacity="0.7" />
      <rect x="44" y="62" width="48" height="6" rx="3" fill="currentColor" opacity="0.4" />
      <rect x="32" y="74" width="28" height="6" rx="3" fill="currentColor" opacity="0.55" />
      <rect x="56" y="86" width="40" height="6" rx="3" fill="currentColor" opacity="0.3" />
    </svg>
  );
}

function TemplatesArt() {
  return (
    <svg viewBox="0 0 120 120" fill="none" width="100%" height="100%">
      <rect
        x="26" y="20" width="68" height="78" rx="8"
        stroke="currentColor" strokeWidth="2.5"
        fill="currentColor" fillOpacity="0.06"
      />
      <rect
        x="18" y="28" width="68" height="78" rx="8"
        stroke="currentColor" strokeWidth="2.5"
        fill="currentColor" fillOpacity="0.12"
      />
      <line x1="28" y1="48" x2="76" y2="48" stroke="currentColor" strokeWidth="2.5" />
      <line x1="28" y1="62" x2="64" y2="62" stroke="currentColor" strokeWidth="2.5" opacity="0.55" />
      <line x1="28" y1="74" x2="70" y2="74" stroke="currentColor" strokeWidth="2.5" opacity="0.55" />
      <line x1="28" y1="86" x2="56" y2="86" stroke="currentColor" strokeWidth="2.5" opacity="0.55" />
    </svg>
  );
}

function TasksArt() {
  return (
    <svg viewBox="0 0 120 120" fill="none" width="100%" height="100%">
      <rect
        x="14" y="20" width="92" height="80" rx="8"
        stroke="currentColor" strokeWidth="2.5"
        fill="currentColor" fillOpacity="0.06"
      />
      <rect x="22" y="32" width="24" height="6" rx="3" fill="currentColor" opacity="0.7" />
      <rect x="52" y="32" width="48" height="6" rx="3" fill="currentColor" opacity="0.4" />
      <rect x="22" y="48" width="36" height="6" rx="3" fill="currentColor" opacity="0.55" />
      <rect x="62" y="48" width="38" height="6" rx="3" fill="currentColor" opacity="0.32" />
      <rect x="22" y="64" width="20" height="6" rx="3" fill="currentColor" opacity="0.7" />
      <rect x="48" y="64" width="52" height="6" rx="3" fill="currentColor" opacity="0.45" />
      <rect x="22" y="80" width="28" height="6" rx="3" fill="currentColor" opacity="0.55" />
      <rect x="56" y="80" width="44" height="6" rx="3" fill="currentColor" opacity="0.3" />
    </svg>
  );
}

function BaselineArt() {
  return (
    <svg viewBox="0 0 120 120" fill="none" width="100%" height="100%">
      <rect
        x="14" y="22" width="92" height="80" rx="8"
        stroke="currentColor" strokeWidth="2.5"
        fill="currentColor" fillOpacity="0.06"
      />
      <path
        d="M22 80 L40 60 L58 70 L78 40 L100 50"
        stroke="currentColor" strokeWidth="2.5" fill="none"
        strokeLinecap="round" strokeLinejoin="round"
      />
      <path
        d="M22 90 L40 78 L58 84 L78 62 L100 70"
        stroke="currentColor" strokeWidth="2.5" fill="none"
        strokeLinecap="round" strokeLinejoin="round"
        strokeDasharray="3 4" opacity="0.55"
      />
      <circle cx="40" cy="60" r="3" fill="currentColor" />
      <circle cx="78" cy="40" r="3" fill="currentColor" />
    </svg>
  );
}

function SearchArt() {
  return (
    <svg viewBox="0 0 120 120" fill="none" width="100%" height="100%">
      <circle
        cx="52" cy="52" r="26"
        stroke="currentColor" strokeWidth="3"
        fill="currentColor" fillOpacity="0.06"
      />
      <line
        x1="72" y1="72" x2="96" y2="96"
        stroke="currentColor" strokeWidth="4" strokeLinecap="round"
      />
      <line
        x1="42" y1="52" x2="62" y2="52"
        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity="0.5"
      />
    </svg>
  );
}
