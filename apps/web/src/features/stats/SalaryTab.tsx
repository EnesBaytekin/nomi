import { MONEY_ERROR_MESSAGES, formatKurus, formatMinorForInput, parseMoneyInput, type SalaryResponse, type User } from "@nomi/shared";
import { useState } from "react";
import { errorMessage } from "../../lib/errors";
import { Button, Card, Notice, TextField, cx } from "../../ui";
import { Dot, EmptyState, InvestmentNote, MonthNav, QueryBoundary } from "./common";
import { formatSignedKurus, monthLabel, shareLabel } from "./format";
import { usePutSalary, useSalary } from "./queries";
import { buildSalaryView, type SalaryCredit, type SalarySegment } from "./salary";

function SalaryForm({ user, data }: { user: User; data: SalaryResponse }) {
  const put = usePutSalary(user.id);
  const [text, setText] = useState(data.salaryMinor === null ? "" : formatMinorForInput(data.salaryMinor));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const explicit = data.salaryMinor !== null && data.salarySourceMonth === data.month;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaved(false);
    const r = parseMoneyInput(text);
    if (!r.ok) {
      setError(MONEY_ERROR_MESSAGES[r.error]);
      return;
    }
    setError(null);
    put.mutate(
      { month: data.month, amountMinor: r.minor },
      { onSuccess: () => setSaved(true), onError: (err) => setError(errorMessage(err)) },
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            label={`${monthLabel(data.month)} maaşı (₺)`}
            inputMode="decimal"
            autoComplete="off"
            value={text}
            error={error}
            placeholder="örn. 45.000"
            onChange={(e) => {
              setText(e.target.value);
              setSaved(false);
            }}
          />
        </div>
        <Button type="submit" variant="primary" disabled={put.isPending} className="mb-0">
          {explicit ? "Güncelle" : "Kaydet"}
        </Button>
      </div>
      {saved && <p role="status" className="text-sm text-good">Maaş kaydedildi.</p>}
      <p className="text-xs text-muted">Bir ay için girilen maaş, değiştirilene kadar sonraki aylara da uygulanır. Ek gelir, Giriş ekranından “Gelir” olarak eklenir.</p>
    </form>
  );
}

function StackedBar({ segments, scale, mark, summary }: { segments: SalarySegment[]; scale: number; mark: number | null; summary: string }) {
  return (
    <div className="relative pt-5">
      <div role="img" aria-label={summary} className="flex h-9 w-full gap-0.5 overflow-hidden rounded-lg bg-surface-2">
        {segments.map((s) => (
          <div
            key={s.key}
            className={cx("h-full min-w-[3px]", s.part === "remainder" && "bg-border")}
            style={{ flexGrow: s.amountMinor, flexBasis: 0, ...(s.color ? { backgroundColor: s.color } : {}), ...(s.part === "investment" ? { backgroundImage: "repeating-linear-gradient(45deg, rgba(0,0,0,.28) 0 3px, transparent 3px 7px)" } : {}) }}
            title={`${s.label}: ${formatKurus(s.amountMinor)}`}
          />
        ))}
        {scale <= 0 && <div className="h-full flex-1" />}
      </div>
      {mark !== null && (
        <div className="pointer-events-none absolute bottom-0 top-0" style={{ left: `${mark * 100}%` }} aria-hidden="true">
          <span className="absolute -top-0 -translate-x-1/2 whitespace-nowrap text-xs font-medium">Gelir</span>
          <span className="absolute bottom-0 top-5 w-0.5 -translate-x-1/2 bg-fg" />
        </div>
      )}
    </div>
  );
}

function Row({ s, base }: { s: SalarySegment; base: number }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="flex min-w-0 items-center gap-2">
        {s.color ? <Dot color={s.color} className={s.part === "investment" ? "rounded-sm" : ""} /> : <span aria-hidden="true" className="inline-block size-3 shrink-0 rounded-full bg-border" />}
        <span className="truncate">{s.label}</span>
      </span>
      <span className="tabular shrink-0 text-right">
        <span className="font-semibold">{formatKurus(s.amountMinor)}</span>
        <span className="ml-2 text-xs text-muted">{shareLabel(s.amountMinor, base)}</span>
      </span>
    </li>
  );
}

function CreditRow({ c }: { c: SalaryCredit }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <span className="flex min-w-0 items-center gap-2">
        <Dot color={c.color} />
        <span className="truncate">{c.label}</span>
        <span className="shrink-0 text-xs text-muted">{c.part === "investment" ? "yatırımdan dönen" : "iade"}</span>
      </span>
      <span className="tabular shrink-0 font-semibold text-good">{formatSignedKurus(c.amountMinor)}</span>
    </li>
  );
}

export function SalaryTab({ user, month, currentMonth, onMonth }: { user: User; month: string; currentMonth: string; onMonth: (m: string) => void }) {
  const q = useSalary(user.id, month);
  return (
    <div className="flex flex-col gap-4">
      <MonthNav month={month} currentMonth={currentMonth} onChange={onMonth} />
      <QueryBoundary q={q}>
        {(d) => {
          const v = buildSalaryView(d);
          const spending = v.segments.filter((s) => s.part === "spending");
          const invest = v.segments.filter((s) => s.part === "investment");
          const rest = v.segments.filter((s) => s.part === "remainder");
          const hasBars = spending.length + invest.length > 0;
          const nothingToShow = !hasBars && v.credits.length === 0;
          const shareBase = v.scaleMinor;
          const summary = `Gelir ${formatKurus(v.totalIncomeMinor)}. Harcama ${formatKurus(d.spendingMinor)}, yatırım ${formatKurus(d.investmentMinor)}${v.creditsMinor > 0 ? `, iade ${formatKurus(v.creditsMinor)}` : ""}, ${d.remainderMinor === null ? "gelir girilmemiş" : d.remainderMinor >= 0 ? `kalan ${formatKurus(d.remainderMinor)}` : `aşım ${formatKurus(d.overspentMinor)}`}.`;
          return (
            <>
              <Card className="flex flex-col gap-3">
                <h2 className="font-semibold">Maaşım nereye gitti?</h2>
                {v.state === "no-income" ? (
                  <Notice tone="warn">{monthLabel(month)} için maaş veya ek gelir yok. Aşağıdan maaş girilirse kalan tutar da hesaplanır. Şimdilik yalnızca harcama ve yatırım gösteriliyor.</Notice>
                ) : (
                  <section aria-label="Gelir" className="flex flex-col">
                    <ul className="divide-y divide-border">
                      {v.incomeRows.map((r) => (
                        <li key={r.key} className="flex items-center justify-between gap-3 py-2">
                          <span className="truncate">{r.label}</span>
                          <span className="tabular shrink-0 font-semibold">{formatKurus(r.amountMinor)}</span>
                        </li>
                      ))}
                    </ul>
                    {v.incomeRows.length > 1 && (
                      <p className="flex justify-between border-t border-border pt-2 font-semibold">
                        <span>Toplam gelir</span>
                        <span className="tabular">{formatKurus(v.totalIncomeMinor)}</span>
                      </p>
                    )}
                  </section>
                )}
                {v.carriedFrom && (
                  <Notice>
                    Bu ay için maaş girilmedi; {monthLabel(v.carriedFrom)} ayında girilen {formatKurus(d.salaryMinor ?? 0)} kullanılıyor. Değişirse aşağıdan güncelleyin.
                  </Notice>
                )}
                {v.state === "over" && (
                  <Notice tone="error">
                    Bu ay gelir {formatKurus(d.overspentMinor)} aşıldı (net harcama ve yatırım {formatKurus(d.spendingMinor + d.investmentMinor)}).
                  </Notice>
                )}
                {nothingToShow ? (
                  <EmptyState title="Bu ay net harcama ve yatırım sıfır">{d.remainderMinor !== null && d.remainderMinor > 0 ? `Gelirin tamamı (${formatKurus(d.remainderMinor)}) kalan.` : "Harcama eklendikçe burada görünür."}</EmptyState>
                ) : (
                  <>
                    <StackedBar segments={v.segments} scale={v.scaleMinor} mark={v.incomeMark} summary={summary} />
                    <div className="flex flex-col gap-4">
                      {spending.length > 0 && (
                        <section aria-label="Harcama">
                          <h3 className="flex justify-between text-sm font-medium text-muted">
                            <span>Harcama</span>
                            <span className="tabular">{formatKurus(d.spendingMinor)}</span>
                          </h3>
                          <ul className="divide-y divide-border">{spending.map((s) => <Row key={s.key} s={s} base={shareBase} />)}</ul>
                        </section>
                      )}
                      {invest.length > 0 && (
                        <section aria-label="Yatırım">
                          <h3 className="flex justify-between text-sm font-medium text-muted">
                            <span>Yatırım (harcama değildir)</span>
                            <span className="tabular">{formatKurus(d.investmentMinor)}</span>
                          </h3>
                          <ul className="divide-y divide-border">{invest.map((s) => <Row key={s.key} s={s} base={shareBase} />)}</ul>
                        </section>
                      )}
                      {v.credits.length > 0 && (
                        <section aria-label="İadeler">
                          <h3 className="flex justify-between text-sm font-medium text-muted">
                            <span>İadeler (harcamadan düşüldü)</span>
                            <span className="tabular">{formatSignedKurus(v.creditsMinor)}</span>
                          </h3>
                          <ul className="divide-y divide-border">{v.credits.map((c) => <CreditRow key={c.key} c={c} />)}</ul>
                          <p className="text-xs text-muted">Bu kategorilerde iade, harcamadan fazla olduğu için çubukta gösterilmez; kullanılabilir tutarı artırır.</p>
                        </section>
                      )}
                      {rest.length > 0 && (
                        <section aria-label="Kalan">
                          <ul>{rest.map((s) => <Row key={s.key} s={s} base={shareBase} />)}</ul>
                        </section>
                      )}
                      {v.state === "over" && (
                        <p className="flex justify-between text-sm font-semibold text-danger">
                          <span>Aşım</span>
                          <span className="tabular">{formatKurus(d.overspentMinor)}</span>
                        </p>
                      )}
                    </div>
                  </>
                )}
                <InvestmentNote>Yatırım, gelirin kullanıldığı yer olarak gösterilir ama harcama toplamına eklenmez. Çizgili alanlar yatırımdır.</InvestmentNote>
              </Card>
              <Card>
                <SalaryForm key={d.month} user={user} data={d} />
              </Card>
            </>
          );
        }}
      </QueryBoundary>
    </div>
  );
}
