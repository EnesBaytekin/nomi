import { formatKurus, type Bucket, type User } from "@nomi/shared";
import { useMemo, useState } from "react";
import { Card, Segmented, cx } from "../../ui";
import { SeriesKey, SeriesLines, type LineSeries } from "./charts";
import { DataTable, Dot, EmptyState, InvestmentNote, MonthNav, QueryBoundary } from "./common";
import { averageLabel, changeKind, comparedPeriodText, rankItems, type Basis, type RankedRow } from "./compare";
import { bucketLabel, formatPercent, formatSignedKurus, monthName } from "./format";
import { allowedBuckets, partialBuckets, PRESETS, pickBucket, rangeForPreset, type PresetId } from "./periods";
import { useCompare, useFullCatalog, useSeries } from "./queries";
import { addSelected, removeSelected, SERIES_SLOTS, type Selected } from "./seriesColors";

type Group = "category" | "type";

function Chip({ selected, disabled, onClick, children }: { selected: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm",
        selected ? "border-accent bg-surface-2 font-semibold" : "border-border bg-surface",
        disabled && "opacity-40",
      )}
    >
      {selected && (
        <span aria-hidden="true" className="text-accent">
          ✓
        </span>
      )}
      {children}
    </button>
  );
}

function RankList({ rows, basis, avgLabel }: { rows: RankedRow[]; basis: Basis; avgLabel: string | null }) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {rows.map(({ item, cmp }) => {
        const kind = changeKind(cmp);
        const up = cmp.deltaMinor > 0;
        return (
          <li key={item.id ?? item.name} className="flex items-center justify-between gap-3 py-2">
            <div className="flex min-w-0 flex-col">
              <span className="flex items-center gap-2">
                {item.color && <Dot color={item.color} />}
                <span className="truncate">{item.name}</span>
              </span>
              <span className="tabular text-xs text-muted">
                {formatKurus(item.currentMinor)} · {basis === "previous" ? "geçen ay" : (avgLabel ?? "ortalama")} {formatKurus(cmp.baseMinor)}
              </span>
            </div>
            <div className={cx("tabular flex shrink-0 flex-col items-end text-sm font-semibold", up ? "text-danger" : "text-good")}>
              <span>
                <span aria-hidden="true">{up ? "▲" : "▼"} </span>
                {formatSignedKurus(cmp.deltaMinor)}
              </span>
              <span className="text-xs font-normal">{kind === "new" ? "yeni" : cmp.percent !== null ? formatPercent(cmp.percent, true) : ""}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Ranking({ user, month, today, group }: { user: User; month: string; today: string; group: Group }) {
  const [basis, setBasis] = useState<Basis>("previous");
  const q = useCompare(user.id, month, group);
  const isCurrent = today.startsWith(month);
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="font-semibold">{group === "category" ? "Kategorilerde" : "Türlerde"} artış ve azalış</h2>
      <QueryBoundary q={q}>
        {(c) => {
          const avg = averageLabel(c.averageMonths);
          const effective: Basis = avg === null ? "previous" : basis;
          const intro = effective === "previous" || avg === null ? `${monthName(c.previousMonth)} ayıyla.` : `${avg.charAt(0).toLocaleUpperCase("tr")}${avg.slice(1)}yla.`;
          const { increases, decreases, unchanged } = rankItems(c.items, effective);
          const prev = monthName(c.previousMonth);
          return (
            <>
              {avg !== null && (
                <Segmented
                  label="Karşılaştırma ölçüsü"
                  value={effective}
                  onChange={setBasis}
                  options={[
                    { value: "previous", label: `${prev} ayına göre` },
                    { value: "average", label: "Ortalamaya göre" },
                  ]}
                />
              )}
              <p className="text-sm text-muted">
                {intro}{" "}
                {comparedPeriodText(c, isCurrent)}
              </p>
              {increases.length === 0 && decreases.length === 0 ? (
                <EmptyState title="Karşılaştırılacak harcama yok">Bu ay ve karşılaştırılan dönemde harcama bulunmuyor.</EmptyState>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  <section aria-label="Artanlar">
                    <h3 className="mb-1 text-sm font-medium text-muted">Artanlar</h3>
                    {increases.length ? <RankList rows={increases} basis={effective} avgLabel={avg} /> : <p className="py-2 text-sm text-muted">Artan alan yok.</p>}
                  </section>
                  <section aria-label="Azalanlar">
                    <h3 className="mb-1 text-sm font-medium text-muted">Azalanlar</h3>
                    {decreases.length ? <RankList rows={decreases} basis={effective} avgLabel={avg} /> : <p className="py-2 text-sm text-muted">Azalan alan yok.</p>}
                  </section>
                </div>
              )}
              {unchanged > 0 && <p className="text-xs text-muted">{unchanged} alanda değişim yok.</p>}
            </>
          );
        }}
      </QueryBoundary>
      <InvestmentNote>Yatırım kalemleri bu listede yer almaz; harcamayla karıştırılmaz.</InvestmentNote>
    </Card>
  );
}

export function CompareTab({
  user,
  month,
  currentMonth,
  today,
  onMonth,
}: {
  user: User;
  month: string;
  currentMonth: string;
  today: string;
  onMonth: (m: string) => void;
}) {
  const [group, setGroup] = useState<Group>("category");
  const [selected, setSelected] = useState<Selected[]>([]);
  const [preset, setPreset] = useState<PresetId>("30d");
  const [bucketPick, setBucketPick] = useState<Bucket>("day");
  const range = useMemo(() => rangeForPreset(preset, today), [preset, today]);
  const bucket = pickBucket(range.from, range.to, bucketPick);
  const buckets = allowedBuckets(range.from, range.to);
  const catalog = useFullCatalog(user.id);

  const ids = selected.map((s) => s.id);
  const series = useSeries(user.id, { ...range, bucket, groupBy: ids.length ? group : "none", ids: ids.length ? ids : undefined });

  function pickPreset(id: PresetId) {
    setPreset(id);
    setBucketPick(PRESETS.find((p) => p.id === id)?.bucket ?? "day");
  }
  function toggle(id: string) {
    setSelected((s) => (s.some((x) => x.id === id) ? removeSelected(s, id) : addSelected(s, id)));
  }
  function changeGroup(g: Group) {
    setGroup(g);
    setSelected([]);
  }
  const full = selected.length >= SERIES_SLOTS;

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Zaman içinde karşılaştır</h2>
        <Segmented
          label="Gruplama"
          value={group}
          onChange={changeGroup}
          options={[
            { value: "category", label: "Kategoriler" },
            { value: "type", label: "Türler" },
          ]}
        />
        <QueryBoundary q={catalog}>
          {(c) => (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted">
                En fazla {SERIES_SLOTS} {group === "category" ? "kategori" : "tür"} seçin ({selected.length}/{SERIES_SLOTS}). Seçmezseniz toplam harcama gösterilir.
              </p>
              {group === "category" ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Kategoriler">
                  {c.categories.map((cat) => (
                    <Chip key={cat.id} selected={selected.some((s) => s.id === cat.id)} disabled={full && !selected.some((s) => s.id === cat.id)} onClick={() => toggle(cat.id)}>
                      <Dot color={cat.color} />
                      {cat.name}
                      {cat.kind === "investment" && <span className="text-xs text-muted">(yatırım)</span>}
                    </Chip>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {c.categories.map((cat) => {
                    const types = c.types.filter((t) => t.categoryId === cat.id);
                    if (!types.length) return null;
                    return (
                      <div key={cat.id} className="flex flex-wrap items-center gap-2" role="group" aria-label={cat.name}>
                        <span className="flex w-full items-center gap-2 text-xs text-muted">
                          <Dot color={cat.color} className="size-2.5" />
                          {cat.name}
                          {cat.kind === "investment" && " (yatırım)"}
                        </span>
                        {types.map((t) => (
                          <Chip key={t.id} selected={selected.some((s) => s.id === t.id)} disabled={full && !selected.some((s) => s.id === t.id)} onClick={() => toggle(t.id)}>
                            {t.name}
                            {t.archivedAt !== null && <span className="text-xs text-muted">(arşiv)</span>}
                          </Chip>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </QueryBoundary>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Dönem">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === preset}
              onClick={() => pickPreset(p.id)}
              className={cx("min-h-11 rounded-full border px-3 text-sm", p.id === preset ? "border-accent bg-surface-2 font-semibold" : "border-border")}
            >
              {p.label}
            </button>
          ))}
        </div>
        <Segmented
          label="Aralık"
          value={bucket}
          onChange={setBucketPick}
          options={[
            { value: "day" as Bucket, label: "Gün" },
            { value: "week" as Bucket, label: "Hafta" },
            { value: "month" as Bucket, label: "Ay" },
          ].filter((o) => buckets.includes(o.value))}
        />
        <QueryBoundary q={series}>
          {(r) => {
            const lines: LineSeries[] = ids.length
              ? selected.flatMap((s) => {
                  const item = r.series.find((x) => x.id === s.id);
                  return item ? [{ key: s.id, name: item.name ?? "", slot: s.slot, amounts: item.amounts }] : [];
                })
              : [{ key: "total", name: "Toplam harcama", slot: 0, amounts: r.totals }];
            const total = lines.reduce((a, l) => a + l.amounts.reduce((x, y) => x + y, 0), 0);
            if (total === 0) {
              return <EmptyState title="Bu dönemde harcama yok">Başka bir dönem veya alan seçmeyi deneyin.</EmptyState>;
            }
            const partial = partialBuckets(r.buckets, bucket, range.from, range.to);
            const summary = `${lines.map((l) => `${l.name} ${formatKurus(l.amounts.reduce((a, b) => a + b, 0))}`).join(", ")}. ${bucketLabel(r.buckets[0] ?? range.from, bucket, true)} ile ${bucketLabel(r.buckets[r.buckets.length - 1] ?? range.to, bucket, true)} arası.`;
            return (
              <div className="flex flex-col gap-2">
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Gösterge">
                  {lines.map((l) => (
                    <li key={l.key}>
                      <SeriesKey slot={l.slot}>
                        {l.name} <span className="tabular text-muted">{formatKurus(l.amounts.reduce((a, b) => a + b, 0))}</span>
                      </SeriesKey>
                    </li>
                  ))}
                </ul>
                <SeriesLines buckets={r.buckets} bucket={bucket} series={lines} summary={summary} partial={partial} />
                {(partial.first || partial.last) && (
                  <p className="text-xs text-muted">
                    {partial.last && `Son nokta (${bucketLabel(r.buckets[r.buckets.length - 1] ?? "", bucket)}) henüz bitmedi, bu yüzden düşük görünebilir. `}
                    {partial.first && "İlk nokta dönemin yalnızca bir kısmını kapsıyor."}
                  </p>
                )}
                <DataTable
                  caption="Karşılaştırma tablosu"
                  head={["Dönem", ...lines.map((l) => l.name)]}
                  rows={r.buckets.map((b, i) => [bucketLabel(b, bucket, true), ...lines.map((l) => formatKurus(l.amounts[i] ?? 0))])}
                />
                <p className="text-xs text-muted">Yatırım harcamaya dahil değildir; yatırım kategorisini seçerseniz ayrı bir çizgi olarak görünür.</p>
              </div>
            );
          }}
        </QueryBoundary>
      </Card>

      <MonthNav month={month} currentMonth={currentMonth} onChange={onMonth} />
      <Ranking user={user} month={month} today={today} group={group} />
    </div>
  );
}

