import { isValidMonth, type User } from "@nomi/shared";
import { useCallback } from "react";
import { useSearchParams } from "react-router";
import { useToday } from "../../lib/hooks";
import { cx } from "../../ui";
import { CompareTab } from "./CompareTab";
import { MonthNav, OfflineBanner } from "./common";
import { ExpensesTab } from "./ExpensesTab";
import { SalaryTab } from "./SalaryTab";
import { SummaryTab } from "./SummaryTab";

export const TABS = [
  { id: "ozet", label: "Özet", title: "Özet" },
  { id: "karsilastir", label: "Karşılaştır", title: "Karşılaştır" },
  { id: "maas", label: "Maaşım", title: "Maaşım nereye gitti?" },
  { id: "harcamalar", label: "Harcamalar", title: "Harcamalar" },
] as const;
export type TabId = (typeof TABS)[number]["id"];

export function parseTab(v: string | null): TabId {
  return TABS.find((t) => t.id === v)?.id ?? "ozet";
}

/** Month from the URL, clamped to the current month (the future has no data). */
export function parseMonthParam(v: string | null, currentMonth: string): string {
  return v && isValidMonth(v) && v <= currentMonth ? v : currentMonth;
}

export function StatsPage({ user }: { user: User }) {
  const [params, setParams] = useSearchParams();
  const today = useToday(user.timezone);
  const currentMonth = today.slice(0, 7);
  const tab = parseTab(params.get("sekme"));
  const month = parseMonthParam(params.get("ay"), currentMonth);

  const setMonth = useCallback(
    (m: string) =>
      setParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          if (m === currentMonth) n.delete("ay");
          else n.set("ay", m);
          return n;
        },
        { replace: true },
      ),
    [setParams, currentMonth],
  );
  function selectTab(id: TabId) {
    const n = new URLSearchParams();
    if (id !== "ozet") n.set("sekme", id);
    if (params.get("ay") && id !== "harcamalar") n.set("ay", params.get("ay") as string);
    setParams(n);
  }

  const active = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-4">
      <h1 className="text-xl font-semibold">İstatistik</h1>
      <div role="tablist" aria-label="İstatistik bölümleri" className="grid grid-cols-4 gap-1 rounded-xl bg-surface-2 p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={t.id === tab}
            aria-controls="stats-panel"
            title={t.title}
            onClick={() => selectTab(t.id)}
            className={cx(
              "min-h-11 min-w-0 whitespace-nowrap rounded-lg px-0 text-[13px] font-medium sm:text-sm",
              t.id === tab ? "bg-surface text-fg shadow-sm" : "text-muted",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <OfflineBanner />
      <div id="stats-panel" role="tabpanel" aria-labelledby={`tab-${active.id}`} className="flex min-w-0 flex-col gap-4">
        {tab === "ozet" && (
          <>
            <MonthNav month={month} currentMonth={currentMonth} onChange={setMonth} />
            <SummaryTab user={user} month={month} today={today} />
          </>
        )}
        {tab === "karsilastir" && <CompareTab user={user} month={month} currentMonth={currentMonth} today={today} onMonth={setMonth} />}
        {tab === "maas" && <SalaryTab user={user} month={month} currentMonth={currentMonth} onMonth={setMonth} />}
        {tab === "harcamalar" && <ExpensesTab user={user} today={today} />}
      </div>
    </div>
  );
}
