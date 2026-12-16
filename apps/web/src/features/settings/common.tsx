import type { ReactNode } from "react";
import { Button, cx } from "../../ui";

export function SectionCard({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Square 44px icon button with a text label for screen readers. */
export function IconButton({
  label,
  children,
  className,
  ...rest
}: { label: string; children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-lg text-fg active:bg-surface-2 disabled:opacity-30",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function MoveButtons({
  name,
  index,
  count,
  disabled,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (delta: -1 | 1) => void;
}) {
  return (
    <>
      <IconButton label={`${name} yukarı taşı`} disabled={disabled || index === 0} onClick={() => onMove(-1)}>
        <span aria-hidden="true">↑</span>
      </IconButton>
      <IconButton label={`${name} aşağı taşı`} disabled={disabled || index === count - 1} onClick={() => onMove(1)}>
        <span aria-hidden="true">↓</span>
      </IconButton>
    </>
  );
}

/** Returns a new array with the element at `index` moved by `delta` (no-op at the ends). */
export function moved<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  const out = [...list];
  if (to < 0 || to >= out.length) return out;
  const [item] = out.splice(index, 1);
  out.splice(to, 0, item as T);
  return out;
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2">{children}</div>;
}

export function SecondaryRow({ children }: { children: ReactNode }) {
  return <div className="flex gap-2 [&>*]:flex-1">{children}</div>;
}

export { Button };
