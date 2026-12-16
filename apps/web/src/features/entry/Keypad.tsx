import type { KeypadKey } from "../../lib/amountInput";
import { cx } from "../../ui";

const KEYS: { key: KeypadKey; label: string; aria?: string }[] = [
  { key: "1", label: "1" },
  { key: "2", label: "2" },
  { key: "3", label: "3" },
  { key: "4", label: "4" },
  { key: "5", label: "5" },
  { key: "6", label: "6" },
  { key: "7", label: "7" },
  { key: "8", label: "8" },
  { key: "9", label: "9" },
  { key: ",", label: ",", aria: "Virgül" },
  { key: "0", label: "0" },
  { key: "backspace", label: "⌫", aria: "Sil" },
];

/** 3x4 in-app keypad. Rows share the height they are given (min 48px each), see EntryScreen. */
export function Keypad({ onKey, className }: { onKey: (key: KeypadKey) => void; className?: string }) {
  return (
    <div className={cx("grid grid-cols-3 auto-rows-fr gap-1.5", className)} role="group" aria-label="Tuş takımı">
      {KEYS.map((k) => (
        <button
          key={k.key}
          type="button"
          aria-label={k.aria}
          onClick={() => onKey(k.key)}
          className={cx(
            "rounded-xl border border-border bg-surface text-2xl font-medium active:bg-surface-2",
            k.key === "backspace" && "bg-surface-2",
          )}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}
