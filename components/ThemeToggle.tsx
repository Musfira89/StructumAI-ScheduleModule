"use client";

// ═══════════════════════════════════════════════════════════════
// THEME TOGGLE — Sun / Moon button
//
// Dark mode is the default (no data-theme attr / data-theme="dark").
// Light mode is opt-in (data-theme="light" on <html>).
// Preference is persisted in localStorage under "scheduler-theme".
//
// The layout.tsx inline script reads localStorage on every page load
// BEFORE React hydrates, eliminating the flash-of-wrong-theme.
// ═══════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";

const STORAGE_KEY = "scheduler-theme";

type Theme = "dark" | "light";

function getStoredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  const attrTheme = document.documentElement.getAttribute("data-theme");
  if (attrTheme === "light") return "light";
  return (localStorage.getItem(STORAGE_KEY) as Theme | null) ?? "dark";
}

function applyTheme(theme: Theme) {
  const html = document.documentElement;
  if (theme === "light") {
    html.setAttribute("data-theme", "light");
  } else {
    html.removeAttribute("data-theme");
  }
  localStorage.setItem(STORAGE_KEY, theme);
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("dark");

  // Sync with whatever the layout script already applied
  useEffect(() => {
    setTheme(getStoredTheme());
  }, []);

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    setTheme(next);
  };

  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggle}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={`scheduler-toolbar-btn ${className ?? ""}`}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
    >
      {isDark ? (
        <Sun className="h-3.5 w-3.5" />
      ) : (
        <Moon className="h-3.5 w-3.5" />
      )}
      <span className="hidden sm:inline">{isDark ? "Light" : "Dark"}</span>
    </button>
  );
}
