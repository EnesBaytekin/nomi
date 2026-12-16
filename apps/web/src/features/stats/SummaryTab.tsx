import { daysInMonth, formatKurus, parseMonth, shiftMonth, type CompareItem, type User } from "@nomi/shared";
import { useState } from "react";
import { Link } from "react-router";
import { Card, Segmented, cx } from "../../ui";
import { DailyBars } from "./charts";
import { Dot, DataTable, EmptyState, InvestmentNote, QueryBoundary } from "./common";
import { comparedPeriodText } from "./compare";
import { dayLabel, formatPercent, formatSignedKurus, monthName, shareLabel } from "./format";
import { useCompare, useSeries } from "./queries";
import { summarizeMonth, summaryRange } from "./summary";

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="flex min-w-0 flex-col gap-0.5 p-3">
      <span className="text-xs text-muted">{label}</span>
      <span className="tabular truncate text-lg font-semibold">{value}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </Card>
  );
}

function ChangeCard({ total, text, month }: { total: CompareItem; text: string; month: string }) {
  const c = total.vsPreviousMonth;
  const prev = monthName(shiftMonth(month, -1));
  let headline: string;
  let tone = "";
  if (c.baseMinor === 0 && total.currentMinor === 0) headline = "Karşılaştıracak harcama yok";
  else if (c.isNew) headline = `${prev} ayında harcama yoktu`;
  else if (c.deltaMinor === 0) headline = "Değişmedi";
  else {
    headline = `${formatSignedKurus(c.deltaMinor)}${c.percent !== null ? ` (${formatPercent(c.percent, true)})` : ""}`;
    tone = c.deltaMinor > 0 ? "text-danger" : "text-good";
  }
  return (
    <Card className="flex flex-col gap-1">
      <h2 className="text-sm font-medium text-muted">{prev} ayına göre değişim</h2>
      <p className={cx("tabular text-xl font-semibold", tone)}>{headline}</p>
      <p className="text-sm text-muted">
        {text} {prev} ayında aynı günlerde: {formatKurus(c.baseMinor)}.
      </p>
    </Card>
  );
}

export function SummaryTab({ user, month, today }: { user: User; month: string; today: string }) {
  const [groupBy, setGroupBy] = useState<"category" | "type">("category");
  const range = summaryRange(month, today);
  const days = useSeries(user.id, { ...range, bucket: "day", groupBy: "none" });
  const invest = useSeries(user.id, { from: `${month}-01`, to: range.to.startsWith(month) ? range.to : `${month}-01`, bucket: "month", groupBy: "none", scope: "investment" });
  const compare = useCompare(user.id, month, groupBy);
  const isCurrent = today.startsWith(month);

  const derive = (s: { buckets: string[]; totals: number[] }) => {
    const sum = summarizeMonth(s, month, today);
    const { year, month: m } = parseMonth(month);
    const lastDay = isCurrent ? sum.daysCounted : daysInMonth(year, m);
    const bars = s.buckets
      .map((d, i) => ({ date: d, amountMinor: s.totals[i] ?? 0 }))
      .filter((d) => d.date.startsWith(month) && Number(d.date.slice(8)) <= lastDay);
    return { sum, bars };
  };
  const investMinor = invest.data?.totals.reduce((a, b) => a + b, 0) ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <QueryBoundary q={days}>
        {(s) => {
          const { sum } = derive(s);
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
              {isCurrent && (
                <p className="-mt-2 text-xs text-muted">
                  Yatırım ayrıca gösterilir: bu ay {formatKurus(investMinor)}. Harcama toplamlarına dahil değildir.
                </p>
              )}
            </>
          );
        }}
      </QueryBoundary>

      <QueryBoundary q={compare}>{(c) => <ChangeCard total={c.total} month={month} text={comparedPeriodText(c, isCurrent)} />}</QueryBoundary>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <div className="min-w-0 lg:col-span-3">
          <QueryBoundary q={days}>
            {(s) => {
              const { sum, bars } = derive(s);
              if (sum.monthMinor === 0) {
                return (
                  <EmptyState title="Bu ay harcama yok">{isCurrent ? "Harcama eklediğinizde grafikler burada görünür." : "Başka bir ay seçebilirsiniz."}</EmptyState>
                );
              }
              return (
                <Card className="flex flex-col gap-2">
                  <h2 className="font-semibold">Günlük harcama</h2>
                  <DailyBars
                    days={bars}
                    averageMinor={sum.dailyAverageMinor}
                    averageLabel={`Günlük ortalama ${formatKurus(sum.dailyAverageMinor)} (${sum.daysCounted} gün)`}
                    summary={`${monthName(month)} günlük harcama. Toplam ${formatKurus(sum.monthMinor)}, günlük ortalama ${formatKurus(sum.dailyAverageMinor)}${sum.peak ? `, en yüksek gün ${dayLabel(sum.peak.date)} ${formatKurus(sum.peak.amountMinor)}` : ""}.`}
                    action={(d) =>
                      d.amountMinor > 0 ? (
                        <Link className="inline-flex min-h-11 items-center text-accent underline" to={`/istatistik?sekme=harcamalar&bas=${d.date}&bit=${d.date}`}>
                          Harcamaları gör
                        </Link>
                      ) : null
                    }
                  />
                  <DataTable caption="Günlük harcama" head={["Gün", "Harcama"]} rows={bars.map((d) => [dayLabel(d.date), formatKurus(d.amountMinor)])} />
                </Card>
              );
            }}
          </QueryBoundary>
        </div>
        <div className="min-w-0 lg:col-span-2">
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
        <QueryBoundary q={compare}>
          {(c) => {
            const items = c.items.filter((i) => i.currentMinor > 0).sort((a, b) => b.currentMinor - a.currentMinor);
            if (items.length === 0) return <EmptyState title="Bu ay için gösterilecek harcama yok" />;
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
        </div>
      </div>
    </div>
  );
}
