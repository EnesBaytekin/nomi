import { formatKurus, monthEnd, type CompareItem, type User } from "@nomi/shared";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Card, Segmented, cx } from "../../ui";
import { Dot, DataTable, EmptyState, InvestmentNote, QueryBoundary } from "./common";
import { comparisonSentence } from "./compare";
import { dayLabel, monthName, shareLabel } from "./format";
import { dailyAmounts, historyRange, monthView } from "./periods";
import { useBounds, useCompare, useHistory, useSalary, useSeries } from "./queries";
import { monthIncomeFigures } from "./salary";
import { summarizeMonth } from "./summary";
import { TimeChart, type View } from "./timechart/TimeChart";

function Figure({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <Card className="flex min-w-0 flex-col gap-0.5 p-3">
      <span className="text-xs text-muted">{label}</span>
      <span className={cx("tabular truncate text-lg font-semibold", tone)}>{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </Card>
  );
}

export function SummaryTab({ user, month, today }: { user: User; month: string; today: string }) {
  const bounds = useBounds(user.id);
  return (
    <QueryBoundary q={bounds}>
      {(b) =>
        b.firstDate === null ? (
          <EmptyState title="Henüz harcama yok">Giriş ekranından harcama eklenince özet ve grafikler burada görünür.</EmptyState>
        ) : (
          <SummaryBody user={user} month={month} today={today} firstDate={b.firstDate} />
        )
      }
    </QueryBoundary>
  );
}

function SummaryBody({ user, month, today, firstDate }: { user: User; month: string; today: string; firstDate: string }) {
  const [groupBy, setGroupBy] = useState<"category" | "type">("category");
  const range = historyRange(firstDate, today);
  const history = useHistory(user.id, range ? { ...range, groupBy: "none" } : null);
  const isCurrent = today.startsWith(month);
  const invest = useSeries(user.id, { from: `${month}-01`, to: isCurrent ? today : monthEnd(month), bucket: "month", groupBy: "none", scope: "investment" });
  const compare = useCompare(user.id, month, groupBy);
  const salary = useSalary(user.id, month);
  const investMinor = invest.data?.totals[0] ?? 0;
  const money = salary.data ? monthIncomeFigures(salary.data) : null;

  return (
    <div className="flex flex-col gap-4">
      <QueryBoundary q={history}>
        {(h) => {
          const sum = summarizeMonth({ buckets: h.buckets, totals: h.totals }, month, today);
          return (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {isCurrent ? (
                  <>
                    <Figure label="Bugün" value={formatKurus(sum.todayMinor)} />
                    <Figure label="Bu hafta" value={formatKurus(sum.weekMinor)} sub="Pazartesiden beri" />
                    <Figure label="Bu ay" value={formatKurus(sum.monthMinor)} />
                    <Figure label="Günlük ortalama" value={formatKurus(sum.dailyAverageMinor)} sub={`${sum.daysCounted} güne göre`} />
                  </>
                ) : (
                  <>
                    <Figure label="Ay toplamı" value={formatKurus(sum.monthMinor)} />
                    <Figure label="Günlük ortalama" value={formatKurus(sum.dailyAverageMinor)} sub={`${sum.daysCounted} güne göre`} />
                    <Figure label="En yüksek gün" value={sum.peak ? formatKurus(sum.peak.amountMinor) : "—"} sub={sum.peak ? dayLabel(sum.peak.date) : undefined} />
                    <Figure label="Yatırım (ayrı)" value={formatKurus(investMinor)} />
                  </>
                )}
              </div>
              {money && (
                <div className="grid grid-cols-2 gap-3">
                  <Figure label="Gelir" value={formatKurus(money.incomeMinor)} sub="Maaş + ek gelir" />
                  {money.remainderMinor < 0 ? (
                    <Figure label="Aşım" value={formatKurus(money.overspentMinor)} sub="Gelirden fazla harcandı" tone="text-danger" />
                  ) : (
                    <Figure label="Kalan" value={formatKurus(money.remainderMinor)} sub="Gelir − harcama − yatırım" />
                  )}
                </div>
              )}
              {isCurrent && (
                <p className="-mt-2 text-xs text-muted">Yatırım ayrıca gösterilir: bu ay {formatKurus(investMinor)}. Harcama toplamlarına dahil değildir.</p>
              )}
              <ChangeLine compare={compare.data} isCurrent={isCurrent} month={month} />
              {range && <MonthChart month={month} today={today} range={range} h={h} sum={sum} />}
            </>
          );
        }}
      </QueryBoundary>
      <TopAreas q={compare} groupBy={groupBy} setGroupBy={setGroupBy} />
    </div>
  );
}

function ChangeLine({ compare, isCurrent, month }: { compare: ReturnType<typeof useCompare>["data"]; isCurrent: boolean; month: string }) {
  if (!compare) return null;
  return (
    <Card className="flex flex-col gap-1">
      <h2 className="text-sm font-medium text-muted">Önceki aya göre</h2>
      <p>{comparisonSentence(compare, "previous", isCurrent)}</p>
      <Link className="inline-flex min-h-11 items-center text-accent underline" to={`/istatistik?sekme=karsilastir&ay=${month}`}>
        Ayrıntılı karşılaştırma
      </Link>
    </Card>
  );
}

function MonthChart({
  month,
  today,
  range,
  h,
  sum,
}: {
  month: string;
  today: string;
  range: { from: string; to: string };
  h: { buckets: string[]; totals: number[] };
  sum: ReturnType<typeof summarizeMonth>;
}) {
  const amounts = useMemo(() => dailyAmounts(h.buckets, h.totals, range.from, range.to), [h, range.from, range.to]);
  const initial = monthView(month, range.from, range.to);
  // The window follows the selected month until it is zoomed or panned; a new month resets it.
  const [state, setState] = useState<{ month: string; view: View } | null>(null);
  const view = state && state.month === month ? state.view : initial;
  const days = useMemo(
    () => h.buckets.map((d, i) => ({ date: d, amountMinor: h.totals[i] ?? 0 })).filter((d) => d.date.startsWith(month) && d.date <= today),
    [h, month, today],
  );
  const series = useMemo(() => [{ key: "total", name: "Harcama", slot: 0, color: "var(--accent)", amounts }], [amounts]);
  return (
    <Card className="flex flex-col gap-2">
      <h2 className="font-semibold">Harcama zaman içinde</h2>
      <TimeChart
        firstDate={range.from}
        lastDate={range.to}
        series={series}
        mode="bars"
        view={view}
        onViewChange={(v) => setState({ month, view: v })}
        summary={`${monthName(month)} ayı harcaması. Toplam ${formatKurus(sum.monthMinor)}, günlük ortalama ${formatKurus(sum.dailyAverageMinor)}${sum.peak ? `, en yüksek gün ${dayLabel(sum.peak.date)} ${formatKurus(sum.peak.amountMinor)}` : ""}. Grafik tüm geçmişte yakınlaştırılıp kaydırılabilir.`}
        action={(b) => (
          <Link className="inline-flex min-h-11 items-center text-accent underline" to={`/gecmis?bas=${b.from}&bit=${b.to}`}>
            Girişleri gör
          </Link>
        )}
      />
      <DataTable caption={`${monthName(month)} günlük harcama`} head={["Gün", "Harcama"]} rows={days.map((d) => [dayLabel(d.date), formatKurus(d.amountMinor)])} />
    </Card>
  );
}

function TopAreas({
  q,
  groupBy,
  setGroupBy,
}: {
  q: ReturnType<typeof useCompare>;
  groupBy: "category" | "type";
  setGroupBy: (g: "category" | "type") => void;
}) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <h2 className="font-semibold">En çok harcanan alanlar</h2>
        <Segmented
          label="Gruplama"
          value={groupBy}
          onChange={setGroupBy}
          options={[
            { value: "category", label: "Kategoriler" },
            { value: "type", label: "Türler" },
          ]}
        />
      </div>
      <QueryBoundary q={q}>
        {(c) => {
          const items: CompareItem[] = c.items.filter((i) => i.currentMinor > 0).sort((a, b) => b.currentMinor - a.currentMinor);
          if (items.length === 0) return <EmptyState title="Bu ay net harcaması olan alan yok" />;
          const max = items[0]?.currentMinor ?? 1;
          return (
            <ul className="flex flex-col gap-3">
              {items.map((i) => (
                <li key={i.id ?? i.name} className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      {i.color && <Dot color={i.color} />}
                      <span className="truncate">{i.name}</span>
                    </span>
                    <span className="tabular shrink-0 font-semibold">
                      {formatKurus(i.currentMinor)} <span className="text-xs font-normal text-muted">{shareLabel(i.currentMinor, c.total.currentMinor)}</span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-surface-2" aria-hidden="true">
                    <div className="h-2 rounded-full" style={{ width: `${Math.max(2, (i.currentMinor / max) * 100)}%`, backgroundColor: i.color ?? "var(--accent)" }} />
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </QueryBoundary>
      <InvestmentNote />
    </Card>
  );
}
