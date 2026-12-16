import type { Bucket } from "@nomi/shared";
import { formatKurus } from "@nomi/shared";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { axisDateLabel, bucketLabel, compactMinor, niceTicks } from "./format";
import { tickInterval } from "./periods";
import { slotStyle } from "./seriesColors";

const TICK = { fill: "var(--muted)", fontSize: 11 } as const;
const AXIS_LINE = { stroke: "var(--border)" } as const;

/** Index under the finger or pointer, from a recharts mouse/click event. */
function indexOf(state: { activeTooltipIndex?: number | string | null } | undefined): number | null {
  const i = state?.activeTooltipIndex;
  if (i === null || i === undefined) return null;
  const n = Number(i);
  return Number.isFinite(n) ? n : null;
}

export interface DayBar {
  date: string;
  amountMinor: number;
}

/**
 * One bar per day. The readout under the chart (not a floating tooltip) shows the touched day, so it is
 * readable under a finger and stays put. `action` is rendered inside the readout for the selected day.
 */
export function DailyBars({
  days,
  averageMinor,
  averageLabel,
  summary,
  action,
}: {
  days: DayBar[];
  averageMinor: number;
  averageLabel: string;
  summary: string;
  action?: (day: DayBar) => ReactNode;
}) {
  const [active, setActive] = useState<number | null>(null);
  const sel = active !== null ? days[active] : undefined;
  const tickEvery = tickInterval(days.length, 10);
  const axis = niceTicks(Math.max(averageMinor, ...days.map((d) => d.amountMinor)));
  return (
    <div className="flex flex-col gap-2">
      <div role="img" aria-label={summary} className="h-48 w-full md:h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={days}
            margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            barCategoryGap="12%"
            onMouseMove={(s) => setActive(indexOf(s))}
            onClick={(s) => setActive(indexOf(s))}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tickFormatter={(d: string) => axisDateLabel(d, "day")} tick={TICK} axisLine={AXIS_LINE} tickLine={false} interval={tickEvery} />
            <YAxis tickFormatter={compactMinor} tick={TICK} axisLine={false} tickLine={false} width={44} ticks={axis.ticks} domain={[0, axis.max]} />
            <Bar dataKey="amountMinor" radius={[4, 4, 0, 0]} isAnimationActive={false}>
              {days.map((d, i) => (
                <Cell key={d.date} fill="var(--accent)" fillOpacity={active === null || active === i ? 1 : 0.45} />
              ))}
            </Bar>
            {averageMinor > 0 && (
              <ReferenceLine y={averageMinor} stroke="var(--fg)" strokeDasharray="5 4" strokeWidth={1.5} />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm" aria-live="polite">
        {sel ? (
          <>
            <span>
              <span className="font-medium">{bucketLabel(sel.date, "day")}</span>{" "}
              <span className="tabular font-semibold">{formatKurus(sel.amountMinor)}</span>
            </span>
            {action?.(sel)}
          </>
        ) : (
          <span className="text-muted">Ayrıntı için bir güne dokunun.</span>
        )}
      </div>
      <p className="flex items-center gap-2 text-xs text-muted">
        <svg width="22" height="6" aria-hidden="true">
          <line x1="0" y1="3" x2="22" y2="3" stroke="var(--fg)" strokeWidth="1.5" strokeDasharray="5 4" />
        </svg>
        {averageLabel}
      </p>
    </div>
  );
}

export interface LineSeries {
  key: string;
  name: string;
  slot: number;
  amounts: number[];
}

function Marker({ cx, cy, shape, color }: { cx?: number; cy?: number; shape: number; color: string }) {
  if (cx === undefined || cy === undefined) return null;
  const r = 4;
  const common = { fill: color, stroke: "var(--surface)", strokeWidth: 1.5 };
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

/** Multi-series line chart over time buckets; touch or hover shows all series for that bucket under the chart. */
export function SeriesLines({
  buckets,
  bucket,
  series,
  summary,
  partial,
}: {
  buckets: string[];
  bucket: Bucket;
  series: LineSeries[];
  summary: string;
  /** First/last bucket only partly covered by the range; flagged in the readout. */
  partial: { first: boolean; last: boolean };
}) {
  const [active, setActive] = useState<number | null>(null);
  const data = buckets.map((b, i) => {
    const row: Record<string, number | string> = { date: b };
    for (const s of series) row[s.key] = s.amounts[i] ?? 0;
    return row;
  });
  const showMarkers = buckets.length <= 31;
  const axis = niceTicks(Math.max(0, ...series.flatMap((s) => s.amounts)));
  const withMonth = bucket === "day" && buckets.length > 1 && (buckets[0] ?? "").slice(0, 7) !== (buckets[buckets.length - 1] ?? "").slice(0, 7);
  const every = tickInterval(buckets.length, bucket === "week" || withMonth ? 5 : bucket === "month" ? 7 : 10);
  const sel = active !== null ? buckets[active] : undefined;
  return (
    <div className="flex flex-col gap-2">
      <div role="img" aria-label={summary} className="h-56 w-full md:h-72">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            onMouseMove={(s) => setActive(indexOf(s))}
            onClick={(s) => setActive(indexOf(s))}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tickFormatter={(d: string) => axisDateLabel(d, bucket, withMonth)} tick={TICK} axisLine={AXIS_LINE} tickLine={false} interval={every} />
            <YAxis tickFormatter={compactMinor} tick={TICK} axisLine={false} tickLine={false} width={44} ticks={axis.ticks} domain={[0, axis.max]} />
            {sel !== undefined && <ReferenceLine x={sel} stroke="var(--muted)" strokeWidth={1} />}
            {series.map((s) => {
              const st = slotStyle(s.slot);
              return (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  type="linear"
                  stroke={st.color}
                  strokeWidth={2}
                  strokeDasharray={st.dash}
                  dot={showMarkers ? (p) => <Marker key={p.key ?? p.index} cx={p.cx} cy={p.cy} shape={st.shape} color={st.color} /> : false}
                  activeDot={false}
                  isAnimationActive={false}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="min-h-11 text-sm" aria-live="polite">
        {sel ? (
          <div className="flex flex-col gap-1">
            <span className="font-medium">
              {bucketLabel(sel, bucket, true)}
              {active === buckets.length - 1 && partial.last && <span className="font-normal text-muted"> (henüz bitmedi)</span>}
              {active === 0 && partial.first && <span className="font-normal text-muted"> (dönemin yalnızca bir kısmı)</span>}
            </span>
            <ul className="flex flex-col gap-0.5">
              {[...series]
                .sort((a, b) => (b.amounts[active ?? 0] ?? 0) - (a.amounts[active ?? 0] ?? 0))
                .map((s) => (
                  <li key={s.key} className="flex items-center justify-between gap-2">
                    <SeriesKey slot={s.slot}>
                      <span className="truncate">{s.name}</span>
                    </SeriesKey>
                    <span className="tabular font-semibold">{formatKurus(s.amounts[active ?? 0] ?? 0)}</span>
                  </li>
                ))}
            </ul>
          </div>
        ) : (
          <span className="text-muted">Ayrıntı için grafiğe dokunun.</span>
        )}
      </div>
    </div>
  );
}
