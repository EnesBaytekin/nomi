import { formatKurus, toDayNumber, type Bucket } from "@nomi/shared";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Marker, SeriesKey } from "../charts";
import { axisDateLabel, bucketLabel, compactMinor } from "../format";
import { slotStyle } from "../seriesColors";
import { captionText } from "./labels";
import {
  buildBuckets,
  chooseUnit,
  clampView,
  fullView,
  niceAxis,
  panView,
  prefixSums,
  sameView,
  viewLength,
  zoomView,
  type TimeBucket,
  type View,
} from "./timeMath";

export interface TimeSeries {
  key: string;
  name: string;
  slot: number;
  /** Optional colour override; the dash and marker still come from `slot`. */
  color?: string;
  /** Integer kuruş per DAY from `firstDate`; may be negative (refunds). */
  amounts: number[];
}

export type { TimeBucket, View };

export interface TimeChartProps {
  /** Inclusive local dates bounding all history; lastDate is today. */
  firstDate: string;
  lastDate: string;
  series: TimeSeries[];
  /** "bars" draws the first series only. */
  mode: "bars" | "lines";
  view: View;
  onViewChange: (view: View) => void;
  /** Screen-reader description of the chart. */
  summary: string;
  averageMinor?: number;
  averageLabel?: string;
  /** Rendered in the readout next to the selected bucket. */
  action?: (bucket: TimeBucket) => ReactNode;
}

const HEIGHT = 224;
const M = { left: 46, right: 8, top: 10, bottom: 22 } as const;
const DRAG_PX = 6;
const BTN =
  "inline-flex h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-surface px-3 text-sm font-medium text-fg disabled:opacity-40";

interface Pt {
  x: number;
  y: number;
}

/** Zoomable, pannable time chart. See the props for the contract; gestures are described in the file header of each handler. */
export function TimeChart({ firstDate, lastDate, series, mode, view, onViewChange, summary, averageMinor, averageLabel, action }: TimeChartProps) {
  const plotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [selected, setSelected] = useState<{ start: string; unit: Bucket } | null>(null);
  // The mouse wheel only zooms after a deliberate click in the chart (or with Ctrl), so page scrolling is never trapped.
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  const arm = useCallback((on: boolean) => {
    armedRef.current = on;
    setArmed(on);
  }, []);

  const shown = useMemo(() => clampView(view, firstDate, lastDate), [view, firstDate, lastDate]);
  const days = viewLength(shown);
  const unit = chooseUnit(days);
  const fromDn = toDayNumber(shown.from);

  const prefixes = useMemo(() => series.map((s) => prefixSums(s.amounts)), [series]);
  const buckets = useMemo(
    () => buildBuckets({ prefixes, firstDate, lastDate, from: shown.from, to: shown.to, unit, pad: mode === "lines" ? 1 : 0 }),
    [prefixes, firstDate, lastDate, shown.from, shown.to, unit, mode],
  );
  const visible = useMemo(() => buckets.filter((b) => b.end >= shown.from && b.start <= shown.to), [buckets, shown.from, shown.to]);
  const shownSeries = mode === "bars" ? series.slice(0, 1) : series;

  const axis = useMemo(() => {
    let lo = 0;
    let hi = 0;
    for (const b of visible) {
      for (const v of b.values.slice(0, shownSeries.length)) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    if (averageMinor !== undefined) {
      lo = Math.min(lo, averageMinor);
      hi = Math.max(hi, averageMinor);
    }
    return niceAxis(lo, hi);
  }, [visible, shownSeries.length, averageMinor]);

  // Controlled view mirrored in a ref so several events inside one frame compose instead of overwriting each other.
  const viewRef = useRef(shown);
  const pendingRef = useRef<View | null>(null);
  const rafRef = useRef(0);
  const plotW = Math.max(width - M.left - M.right, 40);
  const live = useRef({ firstDate, lastDate, onViewChange, shown, plotW });
  useLayoutEffect(() => {
    live.current = { firstDate, lastDate, onViewChange, shown, plotW };
    if (!pendingRef.current) viewRef.current = shown;
  });
  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const commit = useCallback((next: View): boolean => {
    if (sameView(next, viewRef.current)) return false;
    viewRef.current = next;
    pendingRef.current = next;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const p = pendingRef.current;
        pendingRef.current = null;
        if (p) live.current.onViewChange(p);
        // If the parent did not accept it, fall back to what it shows.
        requestAnimationFrame(() => {
          if (!pendingRef.current) viewRef.current = live.current.shown;
        });
      });
    }
    return true;
  }, []);

  const plotH = HEIGHT - M.top - M.bottom;

  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    setWidth(el.clientWidth || 320);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 320));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const zoomBy = useCallback(
    (factor: number, frac = 0.5) => commit(zoomView(viewRef.current, factor, frac, live.current.firstDate, live.current.lastDate)),
    [commit],
  );
  const panBy = useCallback(
    (daysDelta: number) => commit(panView(viewRef.current, daysDelta, live.current.firstDate, live.current.lastDate)),
    [commit],
  );
  const step = () => Math.max(1, Math.round(viewLength(viewRef.current) / 2));

  // Bucket under an x (CSS px inside the plot element).
  const bucketAt = useCallback(
    (x: number): TimeBucket | undefined => {
      const dn = fromDn + (x - M.left) / (live.current.plotW / days);
      let best: TimeBucket | undefined;
      let bestD = Infinity;
      for (const b of visible) {
        const s = toDayNumber(b.start);
        const e = toDayNumber(b.end) + 1;
        if (dn >= s && dn < e) return b;
        const d = Math.min(Math.abs(dn - s), Math.abs(dn - e));
        if (d < bestD) {
          bestD = d;
          best = b;
        }
      }
      return best;
    },
    [visible, fromDn, days],
  );

  const select = (b: TimeBucket | undefined) => {
    if (b) setSelected({ start: b.start, unit: b.unit });
  };

  // Wheel needs a native non-passive listener; preventDefault only when the view really changes.
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !armedRef.current && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      const rect = el.getBoundingClientRect();
      let changed: boolean;
      if (Math.abs(dx) > Math.abs(dy) && !e.ctrlKey) {
        changed = panBy((dx / (live.current.plotW / viewLength(viewRef.current))) * 1);
      } else {
        const frac = Math.min(Math.max((e.clientX - rect.left - M.left) / live.current.plotW, 0), 1);
        changed = zoomBy(Math.exp(Math.max(-60, Math.min(60, dy)) * (e.ctrlKey ? 0.01 : 0.0025)), frac);
      }
      if (changed) e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [panBy, zoomBy]);

  // Pointer gestures: one pointer drags (pan) or taps (select), two pointers pinch. A drag or pinch never selects.
  const pointers = useRef(new Map<number, Pt>());
  const gesture = useRef({ moved: false, startView: shown, startX: 0, startDist: 0, startMid: 0 });
  const localX = (clientX: number) => clientX - (plotRef.current?.getBoundingClientRect().left ?? 0);
  const rebase = () => {
    const pts = [...pointers.current.values()];
    const g = gesture.current;
    g.startView = viewRef.current;
    if (pts.length >= 2) {
      const [a, b] = pts as [Pt, Pt];
      g.startDist = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
      g.startMid = localX((a.x + b.x) / 2);
    } else if (pts[0]) {
      g.startX = pts[0].x;
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType !== "touch") {
      // Keeps the pointer ours until release, even outside the plot, so a press released elsewhere never leaves it stuck.
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
    }
    arm(true);
    if (pointers.current.size === 1) gesture.current.moved = false;
    else gesture.current.moved = true;
    rebase();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pointers.current.get(e.pointerId);
    if (p && e.pointerType === "mouse" && e.buttons === 0) {
      // The button was released without us seeing it: forget the press instead of panning on plain hover.
      pointers.current.delete(e.pointerId);
      gesture.current.moved = true;
      if (pointers.current.size > 0) rebase();
      return;
    }
    if (!p) {
      if (e.pointerType === "mouse") select(bucketAt(localX(e.clientX)));
      return;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    const g = gesture.current;
    const pts = [...pointers.current.values()];
    const len0 = viewLength(g.startView);
    if (pts.length >= 2) {
      const [a, b] = pts as [Pt, Pt];
      const dist = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
      const mid = localX((a.x + b.x) / 2);
      const fracOf = (x: number) => (x - M.left) / live.current.plotW;
      commit(zoomView(g.startView, g.startDist / dist, fracOf(g.startMid), live.current.firstDate, live.current.lastDate, fracOf(mid)));
      return;
    }
    const dx = e.clientX - g.startX;
    if (!g.moved && Math.abs(dx) < DRAG_PX) return;
    if (!g.moved) {
      g.moved = true;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
    }
    commit(panView(g.startView, -dx / (live.current.plotW / len0), live.current.firstDate, live.current.lastDate));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    if (!gesture.current.moved && pointers.current.size === 0) select(bucketAt(localX(e.clientX)));
    if (pointers.current.size > 0) rebase();
  };
  const onLostCapture = (e: React.PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    gesture.current.moved = true;
    if (pointers.current.size > 0) rebase();
  };
  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    gesture.current.moved = true;
    if (pointers.current.size > 0) rebase();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let handled = true;
    switch (e.key) {
      case "+":
      case "=":
        zoomBy(0.6);
        break;
      case "-":
      case "_":
        zoomBy(1 / 0.6);
        break;
      case "ArrowLeft":
        panBy(-Math.max(1, Math.round(viewLength(viewRef.current) / 4)));
        break;
      case "ArrowRight":
        panBy(Math.max(1, Math.round(viewLength(viewRef.current) / 4)));
        break;
      case "Home":
        commit(fullView(firstDate, lastDate));
        break;
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
  };

  // Geometry.
  const dayPx = plotW / days;
  const xOf = (dn: number) => M.left + (dn - fromDn) * dayPx;
  const yOf = (v: number) => M.top + ((axis.max - v) / (axis.max - axis.min || 1)) * plotH;
  const y0 = yOf(0);
  const center = (b: TimeBucket) => xOf((toDayNumber(b.start) + toDayNumber(b.end) + 1) / 2);
  const selBucket = selected ? visible.find((b) => b.start === selected.start && b.unit === selected.unit) : undefined;
  const selIndex = selBucket ? visible.indexOf(selBucket) : -1;

  const withMonth = unit === "day" && shown.from.slice(0, 7) !== shown.to.slice(0, 7);
  const bucketPx = Math.max(dayPx * (unit === "day" ? 1 : unit === "week" ? 7 : 30.4), 1);
  const labelEvery = Math.max(1, Math.ceil((withMonth || unit !== "day" ? 46 : 28) / bucketPx));
  const labelled = visible.filter((_, i) => i % labelEvery === 0).filter((b) => {
    const x = center(b);
    return x >= M.left + 12 && x <= M.left + plotW - 12;
  });
  const showMarkers = visible.length <= 31;
  const atStart = shown.from <= firstDate;
  const atEnd = shown.to >= lastDate;
  const allShown = shown.from <= firstDate && shown.to >= lastDate;
  const atMin = days <= Math.min(7, toDayNumber(lastDate) - toDayNumber(firstDate) + 1);
  const clipId = "tc-clip-" + useIdSuffix();

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium" aria-live="off">
        {captionText(unit, shown.from, shown.to)}
      </p>
      <div
        role="group"
        aria-roledescription="zaman grafiği"
        aria-label={summary}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={() => arm(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) arm(false);
        }}
        className="rounded-lg outline-offset-2"
      >
        <div
          ref={plotRef}
          data-testid="timechart-plot"
          className="w-full cursor-grab select-none active:cursor-grabbing"
          style={{ height: HEIGHT, touchAction: "pan-y" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onLostCapture}
        >
          <svg width={width} height={HEIGHT} aria-hidden="true" className="block">
            <defs>
              <clipPath id={clipId}>
                <rect x={M.left} y={0} width={plotW} height={HEIGHT - M.bottom + 1} />
              </clipPath>
            </defs>
            {axis.ticks.map((t) => (
              <g key={t}>
                <line x1={M.left} x2={M.left + plotW} y1={yOf(t)} y2={yOf(t)} stroke="var(--border)" strokeWidth={1} />
                <text x={M.left - 6} y={yOf(t)} textAnchor="end" dominantBaseline="middle" fill="var(--muted)" fontSize={11}>
                  {compactMinor(t)}
                </text>
              </g>
            ))}
            {axis.min < 0 && <line x1={M.left} x2={M.left + plotW} y1={y0} y2={y0} stroke="var(--muted)" strokeWidth={1.5} />}
            <g clipPath={`url(#${clipId})`}>
              {mode === "bars" &&
                shownSeries[0] &&
                visible.map((b, i) => {
                  const v = b.values[0] ?? 0;
                  const span = (toDayNumber(b.end) + 1 - toDayNumber(b.start)) * dayPx;
                  const w = Math.max(span * (unit === "day" ? 0.8 : 0.7), 1);
                  const top = Math.min(yOf(v), y0);
                  const h = Math.max(Math.abs(yOf(v) - y0), v === 0 ? 0 : 1);
                  return (
                    <rect
                      key={b.start}
                      x={center(b) - w / 2}
                      y={top}
                      width={w}
                      height={h}
                      rx={Math.min(3, w / 2)}
                      fill={shownSeries[0]?.color ?? "var(--accent)"}
                      fillOpacity={b.unfinished ? 0.55 : selIndex < 0 || selIndex === i ? 1 : 0.45}
                      stroke={b.unfinished ? (shownSeries[0]?.color ?? "var(--accent)") : "none"}
                      strokeDasharray={b.unfinished ? "3 2" : undefined}
                    />
                  );
                })}
              {mode === "lines" && selBucket && <line x1={center(selBucket)} x2={center(selBucket)} y1={M.top} y2={M.top + plotH} stroke="var(--muted)" strokeWidth={1} />}
              {mode === "lines" &&
                shownSeries.map((s, si) => {
                  const st = slotStyle(s.slot);
                  const color = s.color ?? st.color;
                  const pts = buckets.map((b) => ({ x: center(b), y: yOf(b.values[si] ?? 0), b }));
                  const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
                  return (
                    <g key={s.key}>
                      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeDasharray={st.dash} strokeLinejoin="round" />
                      {showMarkers && pts.map((p) => <Marker key={p.b.start} cx={p.x} cy={p.y} shape={st.shape} color={color} hollow={p.b.unfinished} />)}
                    </g>
                  );
                })}
              {averageMinor !== undefined && averageMinor !== 0 && (
                <line x1={M.left} x2={M.left + plotW} y1={yOf(averageMinor)} y2={yOf(averageMinor)} stroke="var(--fg)" strokeWidth={1.5} strokeDasharray="5 4" />
              )}
            </g>
            <line x1={M.left} x2={M.left + plotW} y1={HEIGHT - M.bottom} y2={HEIGHT - M.bottom} stroke="var(--border)" />
            {labelled.map((b) => (
              <text key={b.start} x={center(b)} y={HEIGHT - 6} textAnchor="middle" fill="var(--muted)" fontSize={11}>
                {axisDateLabel(b.start, unit, withMonth)}
              </text>
            ))}
          </svg>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2" role="toolbar" aria-label="Grafik zaman aralığı">
        <div className="flex gap-2">
          <button type="button" className={BTN} aria-label="Daha eski" disabled={atStart} onClick={() => panBy(-step())}>
            <span aria-hidden="true">‹</span>
          </button>
          <button type="button" className={BTN} aria-label="Daha yeni" disabled={atEnd} onClick={() => panBy(step())}>
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <div className="flex gap-2">
          <button type="button" className={BTN} aria-label="Yakınlaştır" disabled={atMin} onClick={() => zoomBy(0.6)}>
            <span aria-hidden="true">+</span>
          </button>
          <button type="button" className={BTN} aria-label="Uzaklaştır" disabled={allShown} onClick={() => zoomBy(1 / 0.6)}>
            <span aria-hidden="true">−</span>
          </button>
          <button type="button" className={BTN} aria-label="Tümü" disabled={allShown} onClick={() => commit(fullView(firstDate, lastDate))}>
            Tümü
          </button>
        </div>
      </div>

      <p className="text-xs text-muted">
        {armed
          ? "Tekerlek yakınlaştırır; bırakmak için grafiğin dışına tıklayın."
          : "+ / − düğmeleri veya iki parmakla sıkıştırma yakınlaştırır. Tekerlek için önce grafiğe tıklayın ya da Ctrl basılı tutun."}
      </p>

      <div className="flex min-h-11 flex-col gap-1 text-sm" aria-live="polite">
        {selBucket ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="font-medium">
                {bucketLabel(selBucket.start, selBucket.unit, true)}
                {selBucket.unfinished && <span className="font-normal text-muted"> (henüz bitmedi)</span>}
              </span>
              {mode === "bars" && <span className="tabular font-semibold">{formatKurus(selBucket.values[0] ?? 0)}</span>}
              {action?.(selBucket)}
            </div>
            {mode === "lines" && (
              <ul className="flex flex-col gap-0.5">
                {shownSeries
                  .map((s, i) => ({ s, v: selBucket.values[i] ?? 0 }))
                  .sort((a, b) => b.v - a.v)
                  .map(({ s, v }) => (
                    <li key={s.key} className="flex items-center justify-between gap-2">
                      <SeriesKey slot={s.slot}>
                        <span className="truncate">{s.name}</span>
                      </SeriesKey>
                      <span className="tabular font-semibold">{formatKurus(v)}</span>
                    </li>
                  ))}
              </ul>
            )}
          </>
        ) : (
          <span className="text-muted">Ayrıntı için grafiğe dokunun.</span>
        )}
      </div>
      {mode === "lines" && !selBucket && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {shownSeries.map((s) => (
            <li key={s.key}>
              <SeriesKey slot={s.slot}>
                <span>{s.name}</span>
              </SeriesKey>
            </li>
          ))}
        </ul>
      )}
      {averageMinor !== undefined && averageLabel && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <svg width="22" height="6" aria-hidden="true">
            <line x1="0" y1="3" x2="22" y2="3" stroke="var(--fg)" strokeWidth="1.5" strokeDasharray="5 4" />
          </svg>
          {averageLabel}
        </p>
      )}
    </div>
  );
}

let idCounter = 0;
function useIdSuffix(): string {
  const [id] = useState(() => String(++idCounter));
  return id;
}
