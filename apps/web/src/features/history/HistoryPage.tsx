import { addDays, monthStart, type Direction, type Expense, type User } from "@nomi/shared";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useOutboxItems, useToday } from "../../lib/hooks";
import { netEffectKurus, signedKurus } from "../../lib/signed";
import { Button, Card, Segmented, cx } from "../../ui";
import { Dot, EmptyState, OfflineBanner, QueryBoundary } from "../stats/common";
import { dayLabel, formatTime } from "../stats/format";
import { useFullCatalog, type FullCatalog } from "../stats/queries";
import { ExpenseEditor } from "./ExpenseEditor";
import { filtersToParams, hasAnyFilter, parseFilters, type HistoryFilters } from "./filters";
import { groupByDay, mergeUnsent, type DayGroup, type HistoryEntry } from "./groupExpenses";
import { useHistoryPages } from "./queries";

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

/** Day net per kind, as money effect: "Gider −₺350", "Gelir +₺1.000", "Yatırım −₺500". Zero parts are left out. */
function DayHeader({ g, today }: { g: DayGroup; today: string }) {
  const parts: { label: string; text: string; income: boolean }[] = [];
  if (g.spendingNetMinor !== 0) parts.push({ label: "Gider", text: netEffectKurus(g.spendingNetMinor), income: g.spendingNetMinor < 0 });
  if (g.incomeNetMinor !== 0) parts.push({ label: "Gelir", text: netEffectKurus(-g.incomeNetMinor), income: g.incomeNetMinor > 0 });
  if (g.investmentNetMinor !== 0) parts.push({ label: "Yatırım", text: netEffectKurus(g.investmentNetMinor), income: g.investmentNetMinor < 0 });
  return (
    <div className="flex flex-col gap-0.5 pb-1">
      <h3 className="text-sm font-semibold">{dayTitle(g.date, today)}</h3>
      {parts.length > 0 && (
        <p className="tabular flex flex-wrap gap-x-4 text-sm">
          {parts.map((p) => (
            <span key={p.label}>
              <span className="text-muted">{p.label} </span>
              <span className={cx("font-semibold", p.income && "text-good")}>{p.text}</span>
            </span>
          ))}
        </p>
      )}
      {!g.complete && <p className="text-xs text-muted">Gün sonraki sayfada devam ediyor; toplam henüz tam değil.</p>}
    </div>
  );
}

function Row({ e, user, catalog, onOpen }: { e: HistoryEntry; user: User; catalog: FullCatalog | undefined; onOpen: (e: Expense) => void }) {
  const type = catalog?.typeById.get(e.typeId);
  const cat = type ? catalog?.categoryById.get(type.categoryId) : undefined;
  const income = e.direction === "income";
  const refund = income && cat?.kind === "spending";
  const content = (
    <>
      <span className="tabular w-11 shrink-0 text-sm text-muted">{formatTime(e.occurredAt, user.timezone)}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2">
          {cat && <Dot color={cat.color} className="size-2.5" />}
          <span className="truncate">{type ? type.name : "Bilinmeyen tür"}</span>
          {(type?.archivedAt ?? null) !== null && <span className="shrink-0 text-xs text-muted">(arşiv)</span>}
          {refund && <span className="shrink-0 rounded bg-surface-2 px-1 text-xs text-good">iade</span>}
          {cat?.kind === "investment" && <span className="shrink-0 rounded bg-surface-2 px-1 text-xs text-muted">yatırım</span>}
          {e.unsent && (
            <span className="shrink-0 rounded border border-warn px-1 text-xs text-warn">
              {e.unsent === "failed" ? "gönderilemedi" : "gönderilmedi"}
            </span>
          )}
        </span>
        {e.note && <span className="truncate text-xs text-muted">{e.note}</span>}
      </span>
      <span className={cx("tabular shrink-0 font-semibold", income && "text-good")}>{signedKurus(e.direction, e.amountMinor)}</span>
    </>
  );
  return (
    <li>
      {e.unsent ? (
        <div className="flex min-h-14 w-full items-center gap-3 py-2">{content}</div>
      ) : (
        <button type="button" onClick={() => onOpen(e)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left active:bg-surface-2">
          {content}
        </button>
      )}
    </li>
  );
}

const DIRECTION_VALUE = { all: "all", expense: "expense", income: "income" } as const;

function filterSummary(f: HistoryFilters): string {
  const bits: string[] = [];
  if (f.from || f.to) bits.push(`${f.from ? dayLabel(f.from, true) : "…"} – ${f.to ? dayLabel(f.to, true) : "…"}`);
  else bits.push("Tüm tarihler");
  if (f.direction) bits.push(f.direction === "income" ? "Gelir" : "Gider");
  const n = f.typeIds.length + f.categoryIds.length;
  if (n) bits.push(`${n} seçim`);
  return bits.join(" · ");
}

export function HistoryPage({ user }: { user: User }) {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<Expense | null>(null);
  const today = useToday(user.timezone);
  const filters = useMemo(() => parseFilters(params), [params]);
  const { from, to, direction, typeIds, categoryIds } = filters;
  const filtered = hasAnyFilter(filters);
  const catalogQ = useFullCatalog(user.id);
  const catalog = catalogQ.data;
  const q = useHistoryPages(user.id, filters);
  const outbox = useOutboxItems(user.id);

  function setFilters(patch: Partial<HistoryFilters>) {
    setParams(filtersToParams({ ...filters, ...patch }), { replace: true });
  }
  function toggleIn(key: "typeIds" | "categoryIds", id: string) {
    const list = filters[key];
    setFilters({ [key]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] });
  }

  const all = useMemo(() => q.data?.pages.flatMap((p) => p.expenses) ?? [], [q.data]);
  const hasMore = q.hasNextPage;
  const entries = useMemo(
    () =>
      mergeUnsent(all, outbox, filters, user.timezone, (id) => catalog?.typeById.get(id)?.categoryId, hasMore),
    [all, outbox, filters, user.timezone, catalog, hasMore],
  );
  const groups = useMemo(
    () =>
      groupByDay(
        entries,
        (e) => {
          const t = catalog?.typeById.get(e.typeId);
          return (t ? catalog?.categoryById.get(t.categoryId)?.kind : undefined) ?? "spending";
        },
        hasMore,
      ),
    [entries, catalog, hasMore],
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-4">
      <h1 className="text-xl font-semibold">Geçmiş</h1>
      <OfflineBanner />
      <Card className="flex flex-col gap-3 p-3">
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-semibold">
            <span>Filtre{filtered ? " (açık)" : ""}</span>
            <span className="min-w-0 truncate text-sm font-normal text-muted">{filterSummary(filters)}</span>
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            <Segmented
              label="Yön"
              value={direction ?? DIRECTION_VALUE.all}
              onChange={(v) => setFilters({ direction: v === "all" ? null : (v as Direction) })}
              options={[
                { value: "all", label: "Hepsi" },
                { value: "expense", label: "Gider" },
                { value: "income", label: "Gelir" },
              ]}
            />
            <div className="flex flex-wrap gap-2" role="group" aria-label="Hazır tarih aralığı">
              <Button className="text-sm" onClick={() => setFilters({ from: monthStart(today), to: today })}>
                Bu ay
              </Button>
              <Button className="text-sm" onClick={() => setFilters({ from: addDays(today, -6), to: today })}>
                Son 7 gün
              </Button>
              <Button className="text-sm" onClick={() => setFilters({ from: addDays(today, -29), to: today })}>
                Son 30 gün
              </Button>
              <Button className="text-sm" onClick={() => setFilters({ from: "", to: "" })}>
                Tüm tarihler
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-sm font-medium text-muted">
                Başlangıç
                <input type="date" value={from} max={to || undefined} onChange={(e) => setFilters({ from: e.target.value })} className="min-h-11 rounded-xl border border-border bg-surface px-2 text-base font-normal text-fg" />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-muted">
                Bitiş
                <input type="date" value={to} min={from || undefined} onChange={(e) => setFilters({ to: e.target.value })} className="min-h-11 rounded-xl border border-border bg-surface px-2 text-base font-normal text-fg" />
              </label>
            </div>
            {catalog && (
              <>
                <div role="group" aria-label="Kategori filtresi" className="flex flex-col gap-1">
                  <span className="text-sm font-medium text-muted">Kategoriler</span>
                  <div className="flex flex-wrap gap-2">
                    {catalog.categories.map((c) => (
                      <Toggle key={c.id} on={categoryIds.includes(c.id)} onClick={() => toggleIn("categoryIds", c.id)}>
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
                      <Toggle key={t.id} on={typeIds.includes(t.id)} onClick={() => toggleIn("typeIds", t.id)}>
                        {t.name}
                        {t.archivedAt !== null && <span className="text-xs text-muted">(arşiv)</span>}
                      </Toggle>
                    ))}
                  </div>
                </div>
              </>
            )}
            {filtered && <Button onClick={() => setParams(new URLSearchParams(), { replace: true })}>Tüm filtreleri temizle</Button>}
          </div>
        </details>
      </Card>

      <QueryBoundary q={q}>
        {() =>
          groups.length === 0 ? (
            <EmptyState title={filtered ? "Bu filtreyle kayıt bulunamadı" : "Henüz kayıt yok"}>
              {filtered ? "Tarih aralığını genişletmeyi veya seçimi temizlemeyi deneyin." : "Giriş ekranından ilk kaydınızı ekleyin."}
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              {groups.map((g) => (
                <Card key={g.date} className="p-3">
                  <DayHeader g={g} today={today} />
                  <ul className="divide-y divide-border">
                    {g.items.map((e) => (
                      <Row key={e.id} e={e} user={user} catalog={catalog} onOpen={setOpen} />
                    ))}
                  </ul>
                </Card>
              ))}
              {hasMore ? (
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
