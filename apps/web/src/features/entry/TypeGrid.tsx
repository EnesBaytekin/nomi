import type { Category, ExpenseType } from "@nomi/shared";
import type { CSSProperties } from "react";
import { cx } from "../../ui";

/**
 * 4-column tiles coloured by category. 12 types fill exactly 3 rows with no scrolling; more types
 * scroll inside this grid (rows never get smaller than 48px). Colours are applied through the CSSOM
 * (React style prop), which a strict CSP allows.
 */
export function TypeGrid({
  types,
  categories,
  selectedId,
  onSelect,
}: {
  types: ExpenseType[];
  categories: Category[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const colorOf = new Map(categories.map((c) => [c.id, c.color]));
  return (
    <div
      role="radiogroup"
      aria-label="Harcama türü"
      className="grid min-h-[156px] flex-[3] auto-rows-[minmax(48px,1fr)] grid-cols-4 gap-1.5 overflow-y-auto overscroll-contain"
    >
      {types.map((t) => {
        const selected = t.id === selectedId;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onSelect(t.id)}
            style={{ "--tile": colorOf.get(t.categoryId) ?? "#64748b" } as CSSProperties}
            className={cx(
              "flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 leading-none",
              "border-[color-mix(in_srgb,var(--tile)_50%,transparent)]",
              selected
                ? "bg-[color-mix(in_srgb,var(--tile)_55%,var(--surface))] outline-[3px] -outline-offset-[3px] outline-fg"
                : "bg-[color-mix(in_srgb,var(--tile)_18%,var(--surface))]",
            )}
          >
            <span aria-hidden="true" className="text-xl leading-none">
              {t.icon}
            </span>
            <span className="line-clamp-2 w-full text-center text-[11px] leading-[13px] font-medium break-words">
              {t.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}
