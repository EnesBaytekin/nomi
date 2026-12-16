import { addDays, formatKurus, monthStart, type Expense, type User } from "@nomi/shared";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Button, Card, cx } from "../../ui";
import { Dot, EmptyState, QueryBoundary } from "./common";
import { ExpenseEditor } from "./ExpenseEditor";
import { dayLabel, formatTime } from "./format";
import { groupByDay, type DayGroup } from "./groupExpenses";
import { useExpensePages, useFullCatalog, type FullCatalog } from "./queries";

function csv(v: string | null): string[] {
  return v ? v.split(",").filter(Boolean) : [];
}

function dayTitle(date: string, today: string): string {
  const base = dayLabel(date, date.slice(0, 4) !== today.slice(0, 4));
  if (date === today) return `Bugün · ${base}`;
  if (date === addDays(today, -1)) return `Dün · ${base}`;
  return base;
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx("inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm", on ? "border-accent bg-surface-2 font-semibold" : "border-border")}
    >
      {on && (
        <span aria-hidden="true" className="text-accent">
          ✓
        </span>
      )}
      {children}
    </button>
  );
}

function DayHeader({ g, today, filtered }: { g: DayGroup; today: string; filtered: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 pb-1">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{dayTitle(g.date, today)}</h3>
        <span className="tabular text-sm font-semibold">
          {g.complete ? formatKurus(g.spendingMinor) : `en az ${formatKurus(g.spendingMinor)}`}
        </span>
      </div>
      {(g.investmentMinor > 0 || !g.complete) && (
        <p className="tabular flex flex-wrap justify-between gap-x-3 text-xs text-muted">
          <span>{!g.complete ? "Gün devam ediyor; kalanı sonraki sayfada, toplam henüz tam değil." : filtered ? "Filtreye uyan harcamalar" : ""}</span>
          {g.investmentMinor > 0 && <span>Yatırım (harcama dışı): {formatKurus(g.investmentMinor)}</span>}
        </p>
      )}
    </div>
  );
}

function Row({ e, user, catalog, onOpen }: { e: Expense; user: User; catalog: FullCatalog | undefined; onOpen: (e: Expense) => void }) {
  const type = catalog?.typeById.get(e.typeId);
  const cat = type ? catalog?.categoryById.get(type.categoryId) : undefined;
  return (
    <li>
      <button type="button" onClick={() => onOpen(e)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left active:bg-surface-2">
        <span className="tabular w-11 shrink-0 text-sm text-muted">{formatTime(e.occurredAt, user.timezone)}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            {cat && <Dot color={cat.color} className="size-2.5" />}
            <span className="truncate">{type ? type.name : "Bilinmeyen tür"}</span>
            {(type?.archivedAt ?? null) !== null && <span className="shrink-0 text-xs text-muted">(arşiv)</span>}
            {cat?.kind === "investment" && <span className="shrink-0 rounded bg-surface-2 px-1 text-xs text-muted">yatırım</span>}
          </span>
          {e.note && <span className="truncate text-xs text-muted">{e.note}</span>}
        </span>
        <span className="tabular shrink-0 font-semibold">{formatKurus(e.amountMinor)}</span>
      </button>
    </li>
  );
}

export function ExpensesTab({ user, today }: { user: User; today: string }) {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<Expense | null>(null);
  const from = params.has("bas") ? (params.get("bas") ?? "") : monthStart(today);
  const to = params.has("bit") ? (params.get("bit") ?? "") : today;
  const typeIds = useMemo(() => csv(params.get("tur")), [params]);
  const categoryIds = useMemo(() => csv(params.get("kat")), [params]);
  const filtered = typeIds.length > 0 || categoryIds.length > 0;
  const catalogQ = useFullCatalog(user.id);
  const catalog = catalogQ.data;
  const q = useExpensePages(user.id, { from, to, typeIds, categoryIds });

  function patchParams(p: Record<string, string | null>) {
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(p)) {
          if (v === null) n.delete(k);
          else n.set(k, v);
        }
        return n;
      },
      { replace: true },
    );
  }
  function toggleIn(key: "tur" | "kat", list: string[], id: string) {
    const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    patchParams({ [key]: next.length ? next.join(",") : null });
  }
  const setRange = (f: string, t: string) => patchParams({ bas: f, bit: t });
  const activeCount = (from || to ? 1 : 0) + typeIds.length + categoryIds.length;

  const all = useMemo(() => q.data?.pages.flatMap((p) => p.expenses) ?? [], [q.data]);
  const groups = useMemo(
    () =>
      groupByDay(
        all,
        (e) => {
          const t = catalog?.typeById.get(e.typeId);
          return t ? catalog?.categoryById.get(t.categoryId)?.kind === "investment" : false;
        },
        q.hasNextPage,
      ),
    [all, catalog, q.hasNextPage],
  );

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3 p-3">
        <details open={activeCount > 1 || params.has("bas")}>
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-semibold">
            <span>Filtre</span>
            <span className="text-sm font-normal text-muted">
              {from || to ? `${from ? dayLabel(from, true) : "…"} – ${to ? dayLabel(to, true) : "…"}` : "Tüm tarihler"}
              {filtered ? ` · ${typeIds.length + categoryIds.length} seçim` : ""}
            </span>
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Hazır tarih aralığı">
              <Button className="min-h-11 text-sm" onClick={() => setRange(monthStart(today), today)}>
                Bu ay
              </Button>
              <Button className="text-sm" onClick={() => setRange(addDays(today, -6), today)}>
                Son 7 gün
              </Button>
              <Button className="text-sm" onClick={() => setRange(addDays(today, -29), today)}>
                Son 30 gün
              </Button>
              <Button className="text-sm" onClick={() => setRange("", "")}>
                Tümü
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-sm font-medium text-muted">
                Başlangıç
                <input type="date" value={from} max={to || undefined} onChange={(e) => patchParams({ bas: e.target.value })} className="min-h-11 rounded-xl border border-border bg-surface px-2 text-base font-normal text-fg" />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-muted">
                Bitiş
                <input type="date" value={to} min={from || undefined} onChange={(e) => patchParams({ bit: e.target.value })} className="min-h-11 rounded-xl border border-border bg-surface px-2 text-base font-normal text-fg" />
              </label>
            </div>
            {catalog && (
              <>
                <div role="group" aria-label="Kategori filtresi" className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-muted">Kategoriler</span>
                  <div className="flex flex-wrap gap-2">
                    {catalog.categories.map((c) => (
                      <Toggle key={c.id} on={categoryIds.includes(c.id)} onClick={() => toggleIn("kat", categoryIds, c.id)}>
                        <Dot color={c.color} />
                        {c.name}
                      </Toggle>
                    ))}
                  </div>
                </div>
                <div role="group" aria-label="Tür filtresi" className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-muted">Türler</span>
                  <div className="flex flex-wrap gap-2">
                    {catalog.types.map((t) => (
                      <Toggle key={t.id} on={typeIds.includes(t.id)} onClick={() => toggleIn("tur", typeIds, t.id)}>
                        {t.name}
                        {t.archivedAt !== null && <span className="text-xs text-muted">(arşiv)</span>}
                      </Toggle>
                    ))}
                  </div>
                </div>
                {filtered && (
                  <Button onClick={() => patchParams({ tur: null, kat: null })}>Tür ve kategori seçimini temizle</Button>
                )}
              </>
            )}
          </div>
        </details>
      </Card>

      <QueryBoundary q={q}>
        {() =>
          groups.length === 0 ? (
            <EmptyState title={filtered || from || to ? "Bu filtreyle harcama bulunamadı" : "Henüz harcama yok"}>
              {filtered || from || to ? "Tarih aralığını genişletmeyi veya seçimi temizlemeyi deneyin." : "Giriş ekranından ilk harcamanızı ekleyin."}
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              {groups.map((g) => (
                <Card key={g.date} className="p-3">
                  <DayHeader g={g} today={today} filtered={filtered} />
                  <ul className="divide-y divide-border">
                    {g.items.map((e) => (
                      <Row key={e.id} e={e} user={user} catalog={catalog} onOpen={setOpen} />
                    ))}
                  </ul>
                </Card>
              ))}
              {q.hasNextPage ? (
                <Button onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                  {q.isFetchingNextPage ? "Yükleniyor…" : "Daha fazla yükle"}
                </Button>
              ) : (
                <p className="text-center text-xs text-muted">Hepsi bu kadar. Yatırım harcama toplamlarına dahil değildir.</p>
              )}
              {q.isFetchNextPageError && <p role="alert" className="text-sm text-danger">Sonraki sayfa yüklenemedi. Tekrar deneyin.</p>}
            </div>
          )
        }
      </QueryBoundary>
      <ExpenseEditor user={user} expense={open} catalog={catalog} onClose={() => setOpen(null)} />
    </div>
  );
}
