/**
 * groupedToast — batches repeated toasts of the same "key" into a
 * single growing toast within a short debounce window.
 *
 * Use case: when a user pastes 50 rows or bulk-edits many tasks,
 * we don't want 50 individual success toasts stacking up. Calling
 * groupedToast.success("task-edited", "Task updated") 50 times in
 * a row produces ONE toast that updates to "50 tasks updated".
 *
 * Drop-in replacement for sonner's toast where you'd otherwise
 * fire many small toasts in a tight loop. Existing direct
 * `toast.*` calls are left untouched.
 */

import { toast } from "sonner";

type Variant = "success" | "info" | "warning" | "error";

interface GroupState {
  count: number;
  flushTimer: number | null;
  variant: Variant;
  singularLabel: string;
  /** Optional plural-form override; defaults to "{count} {singular}s". */
  pluralLabel?: (count: number) => string;
}

const groups = new Map<string, GroupState>();
const FLUSH_DELAY_MS = 350; // long enough to batch a burst, short enough to feel instant

function variantFn(v: Variant) {
  return v === "success"
    ? toast.success
    : v === "warning"
    ? toast.warning
    : v === "error"
    ? toast.error
    : toast.info;
}

function flush(key: string) {
  const g = groups.get(key);
  if (!g) return;
  const label =
    g.count === 1
      ? g.singularLabel
      : g.pluralLabel
      ? g.pluralLabel(g.count)
      : `${g.count} ${g.singularLabel.toLowerCase()}s`;
  variantFn(g.variant)(label, { id: `grouped:${key}`, duration: 2400 });
  groups.delete(key);
}

function bump(
  key: string,
  variant: Variant,
  singularLabel: string,
  pluralLabel?: (count: number) => string
) {
  let g = groups.get(key);
  if (!g) {
    g = { count: 0, flushTimer: null, variant, singularLabel, pluralLabel };
    groups.set(key, g);
  }
  g.count++;
  g.variant = variant;
  g.singularLabel = singularLabel;
  g.pluralLabel = pluralLabel;

  // Show a "rolling" loading toast while we accumulate, so the user
  // gets instant feedback. Replaced by the final variant toast on flush.
  const interim =
    g.count === 1
      ? singularLabel
      : pluralLabel
      ? pluralLabel(g.count)
      : `${g.count} ${singularLabel.toLowerCase()}s`;
  toast.message(interim, {
    id: `grouped:${key}`,
    duration: FLUSH_DELAY_MS + 800,
  });

  if (g.flushTimer != null) {
    window.clearTimeout(g.flushTimer);
  }
  g.flushTimer = window.setTimeout(() => flush(key), FLUSH_DELAY_MS);
}

export const groupedToast = {
  success(
    key: string,
    singularLabel: string,
    pluralLabel?: (count: number) => string
  ) {
    bump(key, "success", singularLabel, pluralLabel);
  },
  info(
    key: string,
    singularLabel: string,
    pluralLabel?: (count: number) => string
  ) {
    bump(key, "info", singularLabel, pluralLabel);
  },
  warning(
    key: string,
    singularLabel: string,
    pluralLabel?: (count: number) => string
  ) {
    bump(key, "warning", singularLabel, pluralLabel);
  },
  error(
    key: string,
    singularLabel: string,
    pluralLabel?: (count: number) => string
  ) {
    bump(key, "error", singularLabel, pluralLabel);
  },
  /** Force-flush a group early (e.g. before showing a different toast). */
  flushNow(key: string) {
    const g = groups.get(key);
    if (g?.flushTimer != null) window.clearTimeout(g.flushTimer);
    flush(key);
  },
};
