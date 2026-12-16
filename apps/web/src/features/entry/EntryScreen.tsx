import { useQueryClient } from "@tanstack/react-query";
import { MONEY_ERROR_MESSAGES, formatKurus, type User } from "@nomi/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { amountMinorOf, applyKey, formatAmountText, keyboardToKeypad, type KeypadKey } from "../../lib/amountInput";
import { errorMessage } from "../../lib/errors";
import { useCatalog, useOutboxItems, useToday, useTodayExpenses } from "../../lib/hooks";
import { enqueueCreate, undoExpense } from "../../lib/outbox";
import { sync } from "../../lib/sync";
import { computeTodayTotal } from "../../lib/todayTotal";
import { ui } from "../../lib/uiState";
import { Button, Notice, Spinner } from "../../ui";
import { OutboxDialog } from "../outbox/OutboxDialog";
import { Keypad } from "./Keypad";
import { TypeGrid } from "./TypeGrid";

interface Saved {
  expenseId: string;
  label: string;
}

const TOAST_MS = 8000;

export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function EntryScreen({ user }: { user: User }) {
  const qc = useQueryClient();
  const { catalog, loading, error } = useCatalog(user.id);
  const [amountText, setAmountText] = useState("");
  const [pickedTypeId, setTypeId] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const busy = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = useToday(user.timezone);
  const server = useTodayExpenses(user.id, today);
  const outbox = useOutboxItems(user.id);
  const total = useMemo(
    () => (server.data ? computeTodayTotal(server.data, outbox, today, user.timezone) : null),
    [server.data, outbox, today, user.timezone],
  );

  const types = useMemo(() => catalog?.types ?? [], [catalog]);
  // A type that disappeared (archived elsewhere) can no longer be selected.
  const typeId = pickedTypeId && types.some((t) => t.id === pickedTypeId) ? pickedTypeId : null;
  const amountMinor = amountMinorOf(amountText);
  const canSubmit = amountMinor !== null && typeId !== null;

  useEffect(() => {
    ui.setEntryDirty(amountText !== "" || typeId !== null);
  }, [amountText, typeId]);
  useEffect(() => () => ui.setEntryDirty(false), []);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const press = useCallback((key: KeypadKey) => {
    setHint(null);
    setAmountText((t) => applyKey(t, key));
  }, []);

  const submit = useCallback(async () => {
    if (busy.current) return;
    const minor = amountMinorOf(amountText);
    if (minor === null) {
      const r = amountText === "" ? "empty" : "zero";
      setHint(MONEY_ERROR_MESSAGES[r]);
      return;
    }
    if (!typeId) {
      setHint("Bir tür seçin.");
      return;
    }
    busy.current = true;
    try {
      const id = newId();
      // Write first: the item is durable in IndexedDB before any request is made.
      await enqueueCreate(user.id, { id, typeId, amountMinor: minor, occurredAt: Date.now() });
      const typeName = types.find((t) => t.id === typeId)?.name ?? "";
      setAmountText("");
      setTypeId(null);
      setHint(null);
      setSaveError(null);
      setSaved({ expenseId: id, label: `${formatKurus(minor)} · ${typeName}` });
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setSaved(null), TOAST_MS);
      void sync.flush();
    } catch (e) {
      setSaveError(errorMessage(e));
    } finally {
      busy.current = false;
    }
  }, [amountText, typeId, types, user.id]);

  const undo = useCallback(async () => {
    const s = saved;
    if (!s) return;
    setSaved(null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    try {
      await undoExpense(user.id, s.expenseId);
      void sync.flush();
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  }, [saved, user.id]);

  // Desktop: digit keys, comma and Backspace edit the amount, Enter saves.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Enter") {
        if (t && t.tagName === "BUTTON") return; // the focused button handles its own activation
        e.preventDefault();
        void submit();
        return;
      }
      const k = keyboardToKeypad(e.key);
      if (k) {
        e.preventDefault();
        press(k);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [press, submit]);

  const unsent = outbox.length;
  const failed = outbox.filter((i) => i.state === "failed").length;
  const totalText = total === null ? "—" : formatKurus(total);
  const message = hint ?? saveError;

  return (
    <div className="mx-auto flex h-full w-full max-w-md flex-col gap-1.5 overflow-y-auto px-3 py-1.5 md:my-4 md:h-[min(100%-2rem,46rem)] md:rounded-3xl md:border md:border-border md:bg-surface/60 md:p-4">
      {/* Status row / undo toast share one 44px row, so nothing moves or gets covered. */}
      <div className="flex min-h-11 items-center justify-between gap-2" aria-live="polite">
        {saved ? (
          <>
            <p className="min-w-0 truncate text-sm">
              <span className="font-semibold text-accent">Kaydedildi</span> · {saved.label}
              {total !== null && <span className="text-muted"> · Bugün {formatKurus(total)}</span>}
            </p>
            <Button variant="ghost" className="shrink-0 !px-3 font-semibold" onClick={() => void undo()}>
              Geri al
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">
              Bugün <span className="tabular text-base font-semibold text-fg">{totalText}</span>
            </p>
            {unsent > 0 && (
              <button
                type="button"
                onClick={() => setOutboxOpen(true)}
                className={`min-h-11 shrink-0 rounded-full px-3 text-sm font-medium ${
                  failed > 0 ? "border border-danger text-danger" : "bg-warn-bg text-warn"
                }`}
              >
                {failed > 0 ? `${failed} hata · ` : ""}
                {unsent - failed > 0 ? `${unsent - failed} gönderilmedi` : "Düzelt"}
              </button>
            )}
          </>
        )}
      </div>

      <div className="flex h-[60px] flex-col items-center justify-center" aria-label="Tutar">
        <output
          data-testid="amount"
          className={`tabular text-5xl leading-none font-bold ${amountText === "" ? "text-muted/60" : ""}`}
        >
          <span className="mr-1 text-3xl font-medium text-muted">₺</span>
          {formatAmountText(amountText)}
        </output>
        <p className={`mt-1 h-4 text-xs ${message ? "text-danger" : "text-transparent"}`} role={message ? "alert" : undefined}>
          {message ?? "."}
        </p>
      </div>

      <Keypad onKey={press} />

      {loading ? (
        <div className="min-h-[156px] flex-[3]">
          <Spinner label="Türler yükleniyor" />
        </div>
      ) : error || types.length === 0 ? (
        <div className="min-h-[156px] flex-[3]">
          <Notice tone={error ? "error" : "info"}>
            {error ? "Türler yüklenemedi. Bağlantı gelince yeniden denenecek." : "Henüz aktif bir tür yok."}
          </Notice>
          {error && (
            <Button className="mt-2" onClick={() => void qc.invalidateQueries({ queryKey: ["catalog", user.id] })}>
              Yeniden dene
            </Button>
          )}
        </div>
      ) : (
        <TypeGrid
          types={types}
          categories={catalog?.categories ?? []}
          selectedId={typeId}
          onSelect={(id) => {
            setHint(null);
            setTypeId(id);
          }}
        />
      )}

      <Button
        variant="primary"
        block
        className={`h-[52px] shrink-0 text-lg ${canSubmit ? "" : "opacity-50"}`}
        aria-disabled={!canSubmit}
        onClick={() => void submit()}
      >
        Harcama ekle
      </Button>

      <OutboxDialog open={outboxOpen} onClose={() => setOutboxOpen(false)} userId={user.id} items={outbox} types={types} />
    </div>
  );
}
