import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiError, errorMessage } from "../../lib/errors";
import { Button, Notice, Spinner, cx } from "../../ui";
import { monthLabel } from "./format";
import { useOnline } from "./queries";
import { shiftMonth } from "@nomi/shared";

/** Loading, error (with retry) and offline handling around one query. Stale data stays visible during a failed refetch. */
export function QueryBoundary<T>({ q, children }: { q: Pick<UseQueryResult<T>, "data" | "isPending" | "isError" | "error" | "refetch" | "isFetching">; children: (data: T) => ReactNode }) {
  const online = useOnline();
  if (q.data !== undefined) {
    return (
      <>
        {q.isError && (
          <Notice tone="warn">
            {isOffline(q.error, online) ? "Çevrimdışısınız; gösterilen veriler son yüklenen hâli olabilir." : "Güncellenemedi; gösterilen veriler eski olabilir."}
          </Notice>
        )}
        {children(q.data)}
      </>
    );
  }
  if (q.isPending) return <Spinner />;
  const off = isOffline(q.error, online);
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="error">
        {off ? "Çevrimdışısınız. İstatistikler için internet bağlantısı gerekir." : errorMessage(q.error)}
      </Notice>
      <Button onClick={() => void q.refetch()}>Yeniden dene</Button>
    </div>
  );
}

function isOffline(err: unknown, online: boolean): boolean {
  return !online || (err instanceof ApiError && err.isNetwork);
}

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return <Notice tone="warn">Çevrimdışısınız. Veriler yüklenemeyebilir; düzenleme ve silme bağlantı gerektirir.</Notice>;
}

/** Previous / next month with the label between. */
export function MonthNav({ month, currentMonth, onChange }: { month: string; currentMonth: string; onChange: (m: string) => void }) {
  const atCurrent = month >= currentMonth;
  return (
    <div className="flex items-center justify-between gap-2" role="group" aria-label="Ay seçimi">
      <Button variant="secondary" className="min-w-11 px-3" aria-label="Önceki ay" onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </Button>
      <div className="flex flex-col items-center">
        <span className="text-base font-semibold">{monthLabel(month)}</span>
        {!atCurrent && (
          <button type="button" className="min-h-8 text-sm text-accent" onClick={() => onChange(currentMonth)}>
            Bu aya dön
          </button>
        )}
      </div>
      <Button variant="secondary" className="min-w-11 px-3" aria-label="Sonraki ay" disabled={atCurrent} onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </Button>
    </div>
  );
}

export function Dot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cx("inline-block size-3 shrink-0 rounded-full", className)} style={{ backgroundColor: color }} />;
}

/** A line of small print explaining that investment is outside the spending numbers. */
export function InvestmentNote({ children }: { children?: ReactNode }) {
  return <p className="text-xs text-muted">{children ?? "Yatırım harcamaya dahil değildir; ayrıca gösterilir."}</p>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border p-6 text-center">
      <p className="font-semibold">{title}</p>
      {children && <p className="mt-1 text-sm text-muted">{children}</p>}
    </div>
  );
}

/** Text equivalent of a chart: a collapsed table. */
export function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-2 text-accent">Tablo olarak göster</summary>
      <div className="max-h-72 overflow-auto">
        <table className="w-full border-collapse text-left tabular">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={cx("sticky top-0 bg-surface px-2 py-1 font-medium text-muted", i > 0 && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r[0]} className="border-t border-border">
                {r.map((c, i) => (
                  <td key={i} className={cx("px-2 py-1", i > 0 && "text-right")}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
