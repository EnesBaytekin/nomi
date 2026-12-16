import { MONEY_ERROR_MESSAGES, NOTE_MAX_LENGTH, formatMinorForInput, localDateForInstant, parseMoneyInput, formatKurus, type Expense, type UpdateExpenseRequest, type User } from "@nomi/shared";
import { useState } from "react";
import { errorMessage } from "../../lib/errors";
import { Button, Dialog, Notice, TextField } from "../../ui";
import { dayLabel, formatTime, localToInstant } from "./format";
import { useDeleteExpense, useUpdateExpense, type FullCatalog } from "./queries";

const FIELD = "min-h-11 rounded-xl border border-border bg-surface px-3 text-base text-fg";

function EditorBody({ user, expense, catalog, onClose }: { user: User; expense: Expense; catalog: FullCatalog; onClose: () => void }) {
  const update = useUpdateExpense(user.id);
  const del = useDeleteExpense(user.id);
  const [amount, setAmount] = useState(formatMinorForInput(expense.amountMinor));
  const [typeId, setTypeId] = useState(expense.typeId);
  const [date, setDate] = useState(localDateForInstant(expense.occurredAt, user.timezone));
  const [time, setTime] = useState(formatTime(expense.occurredAt, user.timezone));
  const [note, setNote] = useState(expense.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const busy = update.isPending || del.isPending;
  const typeName = catalog.typeById.get(expense.typeId)?.name ?? "Harcama";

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
    const patch: UpdateExpenseRequest = {};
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
          <span className="font-semibold">{formatKurus(expense.amountMinor)}</span> tutarındaki {typeName} harcaması ({dayLabel(expense.localDate)} {formatTime(expense.occurredAt, user.timezone)}) silinsin mi? Bu işlem geri alınamaz.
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
      <TextField label="Tutar (₺)" inputMode="decimal" autoComplete="off" value={amount} error={amountError} onChange={(e) => setAmount(e.target.value)} />
      <div className="flex flex-col gap-1">
        <label htmlFor="ed-type" className="text-sm font-medium text-muted">
          Tür
        </label>
        <select id="ed-type" className={FIELD} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
          {catalog.categories.map((c) => {
            const types = catalog.types.filter((t) => t.categoryId === c.id && (t.archivedAt === null || t.id === expense.typeId));
            if (!types.length) return null;
            return (
              <optgroup key={c.id} label={c.kind === "investment" ? `${c.name} (yatırım)` : c.name}>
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
        <Button className="flex-1" onClick={onClose} disabled={busy}>
          Kapat
        </Button>
        <Button type="submit" variant="primary" className="flex-1" disabled={busy}>
          Kaydet
        </Button>
      </div>
      <Button variant="ghost" className="text-danger" onClick={() => setConfirming(true)} disabled={busy}>
        Harcamayı sil
      </Button>
    </form>
  );
}

export function ExpenseEditor({ user, expense, catalog, onClose }: { user: User; expense: Expense | null; catalog: FullCatalog | undefined; onClose: () => void }) {
  return (
    <Dialog open={expense !== null && catalog !== undefined} onClose={onClose} title="Harcamayı düzenle">
      {expense && catalog && <EditorBody key={expense.id} user={user} expense={expense} catalog={catalog} onClose={onClose} />}
    </Dialog>
  );
}
