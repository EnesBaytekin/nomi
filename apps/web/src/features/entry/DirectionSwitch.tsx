import type { Direction } from "@nomi/shared";
import { cx } from "../../ui";

const OPTIONS: { value: Direction; label: string }[] = [
  { value: "expense", label: "Gider" },
  { value: "income", label: "Gelir" },
];

/** Gider | Gelir. The selected side is marked with a sign as well as a colour. */
export function DirectionSwitch({ value, onChange }: { value: Direction; onChange: (d: Direction) => void }) {
  return (
    <div role="group" aria-label="Yön" className="flex min-w-0 flex-1 rounded-xl bg-surface-2 p-1">
      {OPTIONS.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cx(
              "min-h-9 flex-1 rounded-lg px-2 text-sm font-semibold",
              !on && "text-muted",
              on && o.value === "expense" && "bg-surface text-fg shadow-sm",
              on && o.value === "income" && "bg-good text-bg shadow-sm",
            )}
          >
            <span aria-hidden="true">{on ? (o.value === "income" ? "+ " : "− ") : ""}</span>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
