import type { ReactNode } from "react";
import { slotStyle } from "./seriesColors";

/** Point marker whose shape depends on the series slot, so a series is never told apart by colour alone. */
export function Marker({ cx, cy, shape, color, hollow = false }: { cx: number; cy: number; shape: number; color: string; hollow?: boolean }) {
  const r = 4;
  const common = { fill: hollow ? "var(--surface)" : color, stroke: hollow ? color : "var(--surface)", strokeWidth: 1.5 };
  switch (shape) {
    case 1:
      return <rect x={cx - r} y={cy - r} width={2 * r} height={2 * r} {...common} />;
    case 2:
      return <polygon points={`${cx},${cy - r - 1} ${cx + r + 1},${cy + r} ${cx - r - 1},${cy + r}`} {...common} />;
    case 3:
      return <polygon points={`${cx},${cy - r - 1} ${cx + r + 1},${cy} ${cx},${cy + r + 1} ${cx - r - 1},${cy}`} {...common} />;
    case 4:
      return <path d={`M${cx - r},${cy - r} L${cx + r},${cy + r} M${cx + r},${cy - r} L${cx - r},${cy + r}`} stroke={color} strokeWidth={2.5} fill="none" />;
    default:
      return <circle cx={cx} cy={cy} r={r} {...common} />;
  }
}

/** Legend swatch that repeats the line's dash and marker, so identity is not colour alone. */
export function SeriesKey({ slot, children }: { slot: number; children: ReactNode }) {
  const s = slotStyle(slot);
  return (
    <span className="inline-flex items-center gap-2">
      <svg width="26" height="12" aria-hidden="true">
        <line x1="0" y1="6" x2="26" y2="6" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash} />
        <Marker cx={13} cy={6} shape={s.shape} color={s.color} />
      </svg>
      {children}
    </span>
  );
}
