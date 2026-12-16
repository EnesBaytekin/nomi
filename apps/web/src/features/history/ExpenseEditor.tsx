import { MONEY_ERROR_MESSAGES, NOTE_MAX_LENGTH, formatMinorForInput, localDateForInstant, parseMoneyInput, type Direction, type Expense, type UpdateExpenseRequest, type User } from "@nomi/shared";
import { useState } from "react";
import { errorMessage } from "../../lib/errors";
import { isTypeAllowed } from "../../lib/entryTypes";
import { signedKurus } from "../../lib/signed";
import { Button, Dialog, Notice, Segmented, TextField } from "../../ui";
import { dayLabel, formatTime, localToInstant } from "../stats/format";
import type { FullCatalog } from "../stats/queries";
import { useDeleteExpense, useUpdateExpense } from "./queries";

const FIELD = "min-h-11 rounded-xl border border-border bg-surface px-3 text-base text-fg";

function EditorBody({ user, expense, catalog, onClose }: { user: User; expense: Expense; catalog: FullCatalog; onClose: () => void }) {
  const update = useUpdateExpense(user.id);
  const del = useDeleteExpense(user.id);
  const [amount, setAmount] = useState(formatMinorForInput(expense.amountMinor));
  const [typeId, setTypeId] = useState(expense.typeId);
  const [direction, setDirection] = useState<Direction>(expense.direction);
  const [date, setDate] = useState(localDateForInstant(expense.occurredAt, user.timezone));
  const [time, setTime] = useState(formatTime(expense.occurredAt, user.timezone));
  const [note, setNote] = useState(expense.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const busy = update.isPending || del.isPending;
  const typeName = catalog.typeById.get(expense.typeId)?.name ?? "Kayıt";
  const kindOf = (id: string) => {
    const t = catalog.typeById.get(id);
    return t ? (catalog.categoryById.get(t.categoryId)?.kind ?? "spending") : undefined;
  };

  function changeDirection(d: Direction) {
    setDirection(d);
    // An expense never goes on an income-kind type: make the user pick again instead of guessing.
    if (!isTypeAllowed(d, kindOf(typeId))) setTypeId("");
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = parseMoneyInput(amount);
    if (!parsed.ok) {
      setAmountError(MONEY_ERROR_MESSAGES[parsed.error]);
      return;
    }
    setAmountError(null);
    if (!date || !time) {
      setError("Tarih ve saat gerekli.");
      return;
    }
    if (!typeId) {
      setError("Bir tür seçin.");
      return;
    }
    if (!isTypeAllowed(direction, kindOf(typeId))) {
      setError("Gelir türlerine gider girilemez.");
      return;
    }
    const patch: UpdateExpenseRequest = {};
    if (direction !== expense.direction) patch.direction = direction;
    if (parsed.minor !== expense.amountMinor) patch.amountMinor = parsed.minor;
    if (typeId !== expense.typeId) patch.typeId = typeId;
    const occurredAt = localToInstant(date, time, user.timezone);
    const sameMinute = Math.floor(occurredAt / 60_000) === Math.floor(expense.occurredAt / 60_000);
    if (!sameMinute) patch.occurredAt = occurredAt;
    const trimmed = note.trim();
    if (trimmed !== (expense.note ?? "")) patch.note = trimmed === "" ? null : trimmed;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    update.mutate({ id: expense.id, patch }, { onSuccess: onClose, onError: (err) => setError(errorMessage(err)) });
  }

  function remove() {
    setError(null);
    del.mutate(expense.id, {
      onSuccess: onClose,
      onError: (err) => {
        setError(errorMessage(err));
        setConfirming(false);
      },
    });
  }

  if (confirming) {
    return (
      <div className="flex flex-col gap-3">
        <p>
          <span className="font-semibold">{signedKurus(expense.direction, expense.amountMinor)}</span> tutarındaki {typeName} kaydı ({dayLabel(expense.localDate)} {formatTime(expense.occurredAt, user.timezone)}) silinsin mi? Bu işlem geri alınamaz.
        </p>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => setConfirming(false)} disabled={busy}>
            Vazgeç
          </Button>
          <Button variant="danger" className="flex-1" onClick={remove} disabled={busy}>
            Sil
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3" noValidate>
      <Segmented
        label="Yön"
        value={direction}
        onChange={changeDirection}
        options={[
          { value: "expense", label: "Gider" },
          { value: "income", label: "Gelir" },
        ]}
      />
      <TextField label="Tutar (₺)" inputMode="decimal" autoComplete="off" value={amount} error={amountError} onChange={(e) => setAmount(e.target.value)} />
      <div className="flex flex-col gap-1">
        <label htmlFor="ed-type" className="text-sm font-medium text-muted">
          Tür
        </label>
        <select id="ed-type" className={FIELD} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
          {typeId === "" && <option value="">Tür seçin</option>}
          {catalog.categories.map((c) => {
            if (!isTypeAllowed(direction, c.kind)) return null;
            const types = catalog.types.filter((t) => t.categoryId === c.id && (t.archivedAt === null || t.id === expense.typeId));
            if (!types.length) return null;
            return (
              <optgroup key={c.id} label={c.kind === "investment" ? `${c.name} (yatırım)` : c.kind === "income" ? `${c.name} (gelir)` : direction === "income" ? `${c.name} (iade)` : c.name}>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.archivedAt !== null ? " (arşiv)" : ""}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Tarih" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <TextField label="Saat" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="ed-note" className="text-sm font-medium text-muted">
          Not
        </label>
        <textarea id="ed-note" rows={2} maxLength={NOTE_MAX_LENGTH} className={`${FIELD} py-2`} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button variant="ghost" className="!px-2 text-danger" onClick={() => setConfirming(true)} disabled={busy}>
          Kaydı sil
        </Button>
        <Button className="flex-1 !px-2" onClick={onClose} disabled={busy}>
          Kapat
        </Button>
        <Button type="submit" variant="primary" className="flex-1 !px-2" disabled={busy}>
          Kaydet
        </Button>
      </div>
    </form>
  );
}

export function ExpenseEditor({ user, expense, catalog, onClose }: { user: User; expense: Expense | null; catalog: FullCatalog | undefined; onClose: () => void }) {
  return (
    <Dialog open={expense !== null && catalog !== undefined} onClose={onClose} title="Kaydı düzenle">
      {expense && catalog && <EditorBody key={expense.id} user={user} expense={expense} catalog={catalog} onClose={onClose} />}
    </Dialog>
  );
}
