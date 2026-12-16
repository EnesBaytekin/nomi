import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TypeEntry, TypeSections } from "../../lib/entryTypes";
import { cx } from "../../ui";

function Row({ entry, selected, onSelect }: { entry: TypeEntry; selected: boolean; onSelect: (id: string) => void }) {
  const { type, category } = entry;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(type.id)}
      style={{ "--tile": category?.color ?? "#64748b" } as CSSProperties}
      className={cx(
        "relative flex min-h-12 w-full shrink-0 items-center gap-1.5 rounded-xl border-2 px-1.5 text-left md:gap-2 md:px-2 leading-tight",
        "border-[color-mix(in_srgb,var(--tile)_45%,transparent)]",
        selected
          ? "bg-[color-mix(in_srgb,var(--tile)_50%,var(--surface))] outline-[3px] -outline-offset-[3px] outline-fg"
          : "bg-[color-mix(in_srgb,var(--tile)_16%,var(--surface))]",
      )}
    >
      <span aria-hidden="true" className="w-5 shrink-0 text-center text-lg leading-none md:w-6 md:text-xl">
        {type.icon}
      </span>
      <span className="line-clamp-2 min-w-0 flex-1 text-xs font-medium md:text-[13px] break-words">{type.name}</span>
      {selected && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-fg text-xs leading-none font-bold text-bg"
        >
          ✓
        </span>
      )}
    </button>
  );
}

/**
 * One vertical, touch-scrollable column of type buttons coloured by category. A fade at the bottom shows
 * that more rows follow. Colours go through the CSSOM (React style prop), which a strict CSP allows.
 */
export function TypeList({
  sections,
  selectedId,
  onSelect,
}: {
  sections: TypeSections;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const measure = useCallback(() => {
    const el = scroller.current;
    if (el) setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, []);
  useEffect(() => {
    measure();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, sections]);

  const group = (label: string, list: TypeEntry[]) => (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1.5">
      {list.map((e) => (
        <Row key={e.type.id} entry={e} selected={e.type.id === selectedId} onSelect={onSelect} />
      ))}
    </div>
  );

  return (
    <div className="relative min-h-0 rounded-2xl border border-border bg-surface/50">
      <div
        ref={scroller}
        onScroll={measure}
        data-testid="type-list"
        aria-label="Tür"
        className="flex h-full flex-col gap-1.5 overflow-y-auto overscroll-contain p-1 pb-5 [scrollbar-width:none]"
      >
        {sections.primary.length > 0 && group(sections.refund.length > 0 ? "Gelir türleri" : "Tür", sections.primary)}
        {sections.refund.length > 0 && (
          <>
            <p className="px-1 pt-1 text-xs font-semibold tracking-wide text-muted uppercase">İade</p>
            {group("İade için türler", sections.refund)}
          </>
        )}
      </div>
      {moreBelow && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 flex h-9 items-end justify-center rounded-b-2xl bg-gradient-to-t from-bg via-bg/80 to-transparent pb-0.5 text-xs text-muted"
        >
          ⌄
        </div>
      )}
    </div>
  );
}
