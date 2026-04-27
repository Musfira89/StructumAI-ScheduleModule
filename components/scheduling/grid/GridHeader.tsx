"use client";

import { GRID_COLUMNS, HEADER_HEIGHT, type ColumnDef, type ColumnField } from "./columns";

interface GridHeaderProps {
  columnWidths: Record<ColumnField, number>;
  onResize: (field: ColumnField, newWidth: number) => void;
  sortState?: { field: ColumnField; direction: "asc" | "desc" } | null;
  onSort?: (field: ColumnField) => void;
  columns?: ColumnDef[];
  allChecked?: boolean;
  someChecked?: boolean;
  onToggleAllChecked?: () => void;
}

export function GridHeader({
  columnWidths,
  onResize,
  sortState,
  onSort,
  columns = GRID_COLUMNS,
  allChecked,
  someChecked,
  onToggleAllChecked,
}: GridHeaderProps) {
  const startDrag = (field: ColumnField, startX: number, startWidth: number) => {
    const col =
      columns.find((c) => c.field === field) ??
      GRID_COLUMNS.find((c) => c.field === field)!;

    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      const newWidth = Math.max(col.minWidth, startWidth + delta);
      onResize(field, newWidth);
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  return (
    <div
      role="row"
      className="sticky top-0 z-10 flex w-full"
      style={{
        height: HEADER_HEIGHT,
        background: "var(--bg-grid-header)",
        borderBottom: "1px solid var(--grid-header-border)",
      }}
    >
      {/* Checkbox header */}
      <div
        className="flex items-center justify-center shrink-0"
        style={{
          width: 32,
          minWidth: 32,
          borderRight: "1px solid var(--grid-border-subtle)",
        }}
      >
        {onToggleAllChecked && (
          <input
            type="checkbox"
            checked={allChecked ?? false}
            ref={(el) => {
              if (el) el.indeterminate = !!(someChecked && !allChecked);
            }}
            onChange={onToggleAllChecked}
            className="h-3.5 w-3.5 rounded cursor-pointer"
            style={{ accentColor: "var(--brand-teal)" }}
          />
        )}
      </div>

      {columns.map((col) => {
        const width = columnWidths[col.field] ?? col.width;
        const isSorted = sortState?.field === col.field;
        const canSort = !!col.sortable && !!onSort;

        return (
          <div
            key={col.field}
            role="columnheader"
            aria-sort={
              isSorted
                ? sortState.direction === "asc"
                  ? "ascending"
                  : "descending"
                : "none"
            }
            className="relative flex items-center"
            style={{
              width,
              minWidth: width,
              borderRight: "1px solid var(--grid-border-subtle)",
              paddingLeft: 8,
              paddingRight: 8,
              background: isSorted ? "rgba(45,189,182,0.08)" : undefined,
              justifyContent:
                col.align === "right"
                  ? "flex-end"
                  : col.align === "center"
                  ? "center"
                  : "flex-start",
            }}
          >
            <button
              type="button"
              disabled={!canSort}
              onClick={() => canSort && onSort(col.field)}
              className="min-w-0 truncate"
              title={canSort ? `Sort by ${col.label}` : col.label}
              style={{
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
                color: isSorted ? "var(--text-primary)" : "var(--text-tertiary)",
                cursor: canSort ? "pointer" : "default",
                background: "none",
                border: "none",
                padding: 0,
              }}
            >
              {col.label}
              {isSorted && (
                <span
                  className="ml-1 normal-case"
                  style={{ fontSize: 9, color: "var(--brand-teal)" }}
                >
                  {sortState.direction === "asc" ? "↑" : "↓"}
                </span>
              )}
            </button>

            {/* Resize handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                e.preventDefault();
                startDrag(col.field, e.clientX, width);
              }}
              className="absolute right-0 top-0 h-full w-1 cursor-col-resize transition-colors"
              style={{ background: "transparent" }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "var(--brand-teal)")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = "transparent")
              }
            />
          </div>
        );
      })}
    </div>
  );
}