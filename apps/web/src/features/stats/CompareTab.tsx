import { formatKurus, type CompareItem, type CompareResponse, type User } from "@nomi/shared";
import { useMemo, useRef, useState } from "react";
import { Button, Card, Segmented, cx } from "../../ui";
import { SeriesKey } from "./charts";
import { Dot, EmptyState, MonthNav, QueryBoundary } from "./common";
import {
  availableBases,
  barLabels,
  barPercent,
  changeKind,
  changeWord,
  comparisonSentence,
  pairScale,
  rankChanges,
  type Basis,
  type RankedRow,
} from "./compare";
import { monthLabel, monthName } from "./format";
import { dailyAmounts, historyRange, matchingQuickRange, QUICK_RANGES, quickView, type QuickRangeId } from "./periods";
import { useBounds, useCompare, useFullCatalog, useHistory } from "./queries";
import { addSelected, removeSelected, SERIES_SLOTS, type Selected } from "./seriesColors";
import { TimeChart, type View } from "./timechart/TimeChart";

type GroupBy = "category" | "type";
const SHORT_LIST = 5;

/** A horizontal bar with its name and amount written out, so the number never depends on the bar or its colour. */
function LabelledBar({ label, valueMinor, kind, scale, thick = false }: { label: string; valueMinor: number; kind: "current" | "base"; scale: number; thick?: boolean }) {
  const pct = barPercent(valueMinor, scale);
  const bar = (
    <span aria-hidden="true" className={cx("block overflow-hidden rounded-full bg-surface-2", thick ? "h-4" : "h-2.5")}>
      <span
        className={cx("block h-full rounded-full", kind === "current" ? "bg-accent" : "bg-muted")}
        style={{
          width: `${pct}%`,
          ...(kind === "base" ? { backgroundImage: "repeating-linear-gradient(45deg, var(--surface) 0 2px, transparent 2px 6px)" } : {}),
        }}
      />
    </span>
  );
  if (thick) {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 text-muted">{label}</span>
          <span className="tabular shrink-0 font-semibold">{formatKurus(valueMinor)}</span>
        </div>
        {bar}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 text-sm">
      <span className="truncate text-xs text-muted">{label}</span>
      {bar}
      <span className="tabular text-right font-semibold">{formatKurus(valueMinor)}</span>
    </div>
  );
}

function BasisPicker({ basis, bases, averageMonths, onChange }: { basis: Basis; bases: Basis[]; averageMonths: number; onChange: (b: Basis) => void }) {
  if (bases.length < 2) return null;
  return (
    <Segmented
      label="Neyle karşılaştırılsın"
      value={basis}
      onChange={onChange}
      options={[
        { value: "previous", label: "Geçen ay" },
        { value: "average", label: `Son ${averageMonths} ay ortalaması` },
      ]}
    />
  );
}

function ChangeCard({ r, basis, setBasis, isCurrent }: { r: CompareResponse; basis: Basis; setBasis: (b: Basis) => void; isCurrent: boolean }) {
  const bases = availableBases(r.averageMonths);
  const eff = bases.includes(basis) ? basis : "previous";
  const c = eff === "previous" ? r.total.vsPreviousMonth : r.total.vsAverage3Months;
  const labels = barLabels(r, eff, isCurrent);
  const scale = Math.max(r.total.currentMinor, c.baseMinor, 1);
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{isCurrent ? "Bu ay, geçen aya göre" : `${monthLabel(r.month)}, önceki aya göre`}</h2>
      <p className="text-base">{comparisonSentence(r, eff, isCurrent)}</p>
      <div className="flex flex-col gap-2">
        <LabelledBar label={labels.current} valueMinor={r.total.currentMinor} kind="current" scale={scale} thick />
        <LabelledBar label={labels.base} valueMinor={c.baseMinor} kind="base" scale={scale} thick />
      </div>
      <BasisPicker basis={eff} bases={bases} averageMonths={r.averageMonths} onChange={setBasis} />
    </Card>
  );
}

function RowButton({ row, labels, scale, chosen, onToggle }: { row: RankedRow; labels: { current: string; base: string }; scale: number; chosen: boolean; onToggle: () => void }) {
  const kind = changeKind(row.cmp);
  const arrow = kind === "up" ? "▲" : kind === "down" ? "▼" : kind === "new" ? "●" : "＝";
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onToggle}
      className={cx(
        "flex min-h-11 w-full flex-col gap-1.5 rounded-xl border px-3 py-2 text-left",
        chosen ? "border-accent bg-surface-2 ring-2 ring-accent" : "border-border bg-surface",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 font-medium">
          {row.item.color && <Dot color={row.item.color} />}
          <span className="truncate">{row.item.name}</span>
        </span>
        <span className="tabular shrink-0 text-sm font-semibold">
          <span aria-hidden="true">{arrow} </span>
          {changeWord(row.cmp)}
        </span>
      </span>
      <LabelledBar label={labels.current} valueMinor={row.item.currentMinor} kind="current" scale={scale} />
      <LabelledBar label={labels.base} valueMinor={row.cmp.baseMinor} kind="base" scale={scale} />
      {chosen && <span className="text-xs font-medium text-accent">✓ Aşağıdaki grafikte gösteriliyor</span>}
    </button>
  );
}

function WhereCard({
  r,
  basis,
  groupBy,
  setGroupBy,
  isCurrent,
  selected,
  onToggle,
  notice,
  onGoChart,
}: {
  r: CompareResponse;
  basis: Basis;
  groupBy: GroupBy;
  setGroupBy: (g: GroupBy) => void;
  isCurrent: boolean;
  selected: Selected[];
  onToggle: (item: CompareItem) => void;
  notice: string | null;
  onGoChart: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const bases = availableBases(r.averageMonths);
  const eff = bases.includes(basis) ? basis : "previous";
  const rows = useMemo(() => rankChanges(r.items, eff), [r.items, eff]);
  const scale = pairScale(rows);
  const base = barLabels(r, eff, isCurrent).base;
  const labels = { current: isCurrent ? "Bu ay" : monthName(r.month), base: eff === "average" ? "Ortalama" : isCurrent ? "Geçen ay" : base };
  const shown = showAll ? rows : rows.slice(0, SHORT_LIST);
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">Nerede değişti?</h2>
      <Segmented
        label="Gruplama"
        value={groupBy}
        onChange={setGroupBy}
        options={[
          { value: "category", label: "Kategoriler" },
          { value: "type", label: "Türler" },
        ]}
      />
      <p className="text-xs text-muted">En çok değişenden başlar. Bir satıra dokununca aşağıdaki zaman grafiğine eklenir.</p>
      {rows.length === 0 ? (
        <EmptyState title="İki dönemde de net harcama sıfır" />
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((row) => (
            <li key={row.item.id ?? row.item.name}>
              <RowButton row={row} labels={labels} scale={scale} chosen={selected.some((s) => s.id === row.item.id)} onToggle={() => onToggle(row.item)} />
            </li>
          ))}
        </ul>
      )}
      {rows.length > SHORT_LIST && (
        <Button variant="secondary" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Kısalt" : `Tümünü göster (${rows.length})`}
        </Button>
      )}
      {notice && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 text-sm">
          <span>{notice}</span>
          <button type="button" className="min-h-11 text-accent underline" onClick={onGoChart}>
            Grafiğe git
          </button>
        </p>
      )}
    </Card>
  );
}

interface Candidate {
  id: string;
  name: string;
  color: string | null;
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm",
        pressed ? "border-accent bg-surface-2 font-medium ring-1 ring-accent" : "border-border bg-surface",
      )}
    >
      {pressed && <span aria-hidden="true">✓</span>}
      {children}
    </button>
  );
}

function OverTimeCard({
  user,
  today,
  firstDate,
  groupBy,
  selected,
  names,
  candidates,
  onToggleId,
  onClear,
  chartRef,
}: {
  user: User;
  today: string;
  firstDate: string;
  groupBy: GroupBy;
  selected: Selected[];
  names: Map<string, Candidate>;
  candidates: Candidate[];
  onToggleId: (id: string) => void;
  onClear: () => void;
  chartRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const range = historyRange(firstDate, today);
  const ids = selected.map((s) => s.id);
  const q = useHistory(user.id, range ? { ...range, groupBy: ids.length ? groupBy : "none", ids } : null);
  const [viewState, setView] = useState<View | null>(null);
  const first = range?.from ?? firstDate;
  const last = range?.to ?? today;
  const view = viewState ?? quickView("3m", first, last);
  const active = matchingQuickRange(view, first, last);

  const series = useMemo(() => {
    if (!q.data || !range) return [];
    if (ids.length === 0) {
      return [{ key: "total", name: "Toplam harcama", slot: 0, amounts: dailyAmounts(q.data.buckets, q.data.totals, range.from, range.to) }];
    }
    return selected.flatMap((s) => {
      const item = q.data.series.find((x) => x.id === s.id);
      return item
        ? [{ key: s.id, name: names.get(s.id)?.name ?? item.name ?? "—", slot: s.slot, amounts: dailyAmounts(q.data.buckets, item.amounts, range.from, range.to) }]
        : [];
    });
  }, [q.data, range, selected, ids.length, names]);

  const summaryNames = ids.length === 0 ? "Toplam harcama" : selected.map((s) => names.get(s.id)?.name ?? "—").join(", ");
  return (
    <Card className="flex flex-col gap-3">
      <h2 ref={chartRef} className="scroll-mt-20 font-semibold">
        Zaman içinde
      </h2>
      <details className="rounded-xl border border-border">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm">
          <span className="min-w-0 truncate">
            <span className="text-muted">Gösterilen: </span>
            <span className="font-medium">{summaryNames}</span>
          </span>
          <span className="shrink-0 text-accent">Değiştir</span>
        </summary>
        <div className="flex flex-col gap-2 px-3 pb-3">
          <p className="text-xs text-muted">En fazla {SERIES_SLOTS} tane seçilebilir.</p>
          <div className="flex flex-wrap gap-2">
            <Chip pressed={ids.length === 0} onClick={onClear}>
              Toplam harcama
            </Chip>
            {candidates.map((c) => {
              const sel = selected.find((s) => s.id === c.id);
              return (
                <Chip key={c.id} pressed={!!sel} onClick={() => onToggleId(c.id)}>
                  {sel ? <SeriesKey slot={sel.slot}>{c.name}</SeriesKey> : <>{c.color && <Dot color={c.color} />}{c.name}</>}
                </Chip>
              );
            })}
          </div>
        </div>
      </details>
      <div role="group" aria-label="Hızlı aralık" className="flex rounded-xl bg-surface-2 p-1">
        {QUICK_RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={active === r.id}
            onClick={() => setView(quickView(r.id as QuickRangeId, first, last))}
            className={cx("min-h-10 flex-1 rounded-lg px-2 text-sm font-medium", active === r.id ? "bg-surface text-fg shadow-sm" : "text-muted")}
          >
            {r.label}
          </button>
        ))}
      </div>
      <QueryBoundary q={q}>
        {() =>
          range && series.length > 0 ? (
            <div className={cx(q.isPlaceholderData && "opacity-60")} aria-busy={q.isPlaceholderData}>
              <TimeChart
                firstDate={range.from}
                lastDate={range.to}
                series={series}
                mode="lines"
                view={view}
                onViewChange={setView}
                summary={`Zaman içinde harcama: ${summaryNames}. Grafik tüm geçmişte yakınlaştırılıp kaydırılabilir.`}
              />
            </div>
          ) : (
            <EmptyState title="Gösterilecek veri yok" />
          )
        }
      </QueryBoundary>
    </Card>
  );
}

export function CompareTab({ user, month, currentMonth, today, onMonth }: { user: User; month: string; currentMonth: string; today: string; onMonth: (m: string) => void }) {
  const [groupBy, setGroupBy] = useState<GroupBy>("category");
  const [basis, setBasis] = useState<Basis>("previous");
  const [selected, setSelected] = useState<Selected[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const chartRef = useRef<HTMLHeadingElement>(null);
  const bounds = useBounds(user.id);
  const q = useCompare(user.id, month, groupBy);
  const catalog = useFullCatalog(user.id);
  const isCurrent = month === currentMonth;

  const candidates = useMemo<Candidate[]>(() => {
    if (catalog.data) {
      // Investments can be charted on request but stay labelled; income is not comparable with spending.
      const charted = catalog.data.categories.filter((c) => c.kind !== "income");
      const label = (name: string, kind: string | undefined) => (kind === "investment" && name.toLocaleLowerCase("tr") !== "yatırım" ? `${name} (yatırım)` : name);
      if (groupBy === "category") return charted.map((c) => ({ id: c.id, name: label(c.name, c.kind), color: c.color }));
      const byId = new Map(charted.map((c) => [c.id, c]));
      return catalog.data.types.flatMap((t) => {
        const cat = byId.get(t.categoryId);
        return cat && !t.archivedAt ? [{ id: t.id, name: label(t.name, cat.kind), color: cat.color }] : [];
      });
    }
    return (q.data?.items ?? []).flatMap((i) => (i.id ? [{ id: i.id, name: i.name, color: i.color }] : []));
  }, [catalog.data, q.data, groupBy]);
  const names = useMemo(() => {
    const m = new Map<string, Candidate>();
    for (const i of q.data?.items ?? []) if (i.id) m.set(i.id, { id: i.id, name: i.name, color: i.color });
    for (const c of candidates) m.set(c.id, c);
    return m;
  }, [candidates, q.data]);

  function changeGroup(g: GroupBy) {
    setGroupBy(g);
    setSelected([]);
    setNotice(null);
  }
  function toggleId(id: string, name?: string) {
    const label = name ?? names.get(id)?.name ?? "Seçilen";
    if (selected.some((s) => s.id === id)) {
      setSelected(removeSelected(selected, id));
      setNotice(`${label} grafikten çıkarıldı.`);
    } else if (selected.length >= SERIES_SLOTS) {
      setNotice(`Grafikte en fazla ${SERIES_SLOTS} tane gösterilebilir; önce birini çıkarın.`);
    } else {
      setSelected(addSelected(selected, id));
      setNotice(`${label} aşağıdaki “Zaman içinde” grafiğine eklendi.`);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <MonthNav month={month} currentMonth={currentMonth} onChange={onMonth} />
      <QueryBoundary q={bounds}>
        {(b) =>
          b.firstDate === null ? (
            <EmptyState title="Henüz harcama yok">Giriş ekranından harcama eklendikçe karşılaştırmalar burada görünür.</EmptyState>
          ) : (
            <>
              <QueryBoundary q={q}>
                {(r) => (
                  <>
                    <ChangeCard r={r} basis={basis} setBasis={setBasis} isCurrent={isCurrent} />
                    <WhereCard
                      r={r}
                      basis={basis}
                      groupBy={groupBy}
                      setGroupBy={changeGroup}
                      isCurrent={isCurrent}
                      selected={selected}
                      onToggle={(item) => item.id && toggleId(item.id, item.name)}
                      notice={notice}
                      onGoChart={() => chartRef.current?.scrollIntoView({ block: "start" })}
                    />
                  </>
                )}
              </QueryBoundary>
              <OverTimeCard
                user={user}
                today={today}
                firstDate={b.firstDate}
                groupBy={groupBy}
                selected={selected}
                names={names}
                candidates={candidates}
                onToggleId={toggleId}
                onClear={() => {
                  setSelected([]);
                  setNotice(null);
                }}
                chartRef={chartRef}
              />
            </>
          )
        }
      </QueryBoundary>
    </div>
  );
}
