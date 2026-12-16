import { formatKurus, type ExpenseType } from "@nomi/shared";
import { useState } from "react";
import { changeType, discardItem, type OutboxItem } from "../../lib/outbox";
import { sync } from "../../lib/sync";
import { Button, Dialog, Notice } from "../../ui";

/** Error codes where choosing another type can fix a rejected create. */
const TYPE_FIXABLE = new Set(["TYPE_ARCHIVED", "NOT_FOUND"]);

function timeOf(ms: number): string {
  return new Date(ms).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function ItemRow({ item, types }: { item: OutboxItem; types: ExpenseType[] }) {
  const [pick, setPick] = useState("");
  const typeName = types.find((t) => t.id === item.payload?.typeId)?.name ?? "Bilinmeyen tür";
  const title =
    item.kind === "create" && item.payload
      ? `${formatKurus(item.payload.amountMinor)} · ${typeName}`
      : "Geri alma (silme) isteği";
  const failed = item.state === "failed";
  const fixable = failed && item.kind === "create" && !!item.error?.code && TYPE_FIXABLE.has(item.error.code);

  return (
    <li className="rounded-xl border border-border p-3">
      <p className="font-medium">{title}</p>
      <p className="text-sm text-muted">
        {item.payload ? timeOf(item.payload.occurredAt) : timeOf(item.createdAt)}
        {" · "}
        {failed ? "Gönderilemedi" : "Gönderilmeyi bekliyor"}
      </p>
      {item.error && <p className={`mt-1 text-sm ${failed ? "text-danger" : "text-muted"}`}>{item.error.message}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {fixable && (
          <>
            <select
              aria-label="Yeni tür"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="min-h-11 rounded-xl border border-border bg-surface px-2"
            >
              <option value="">Tür seçin</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.icon} {t.name}
                </option>
              ))}
            </select>
            <Button
              variant="primary"
              disabled={!pick}
              onClick={async () => {
                await changeType(item.seq, pick);
                void sync.flush();
              }}
            >
              Türü değiştir ve gönder
            </Button>
          </>
        )}
        <Button variant={failed ? "danger" : "secondary"} onClick={() => void discardItem(item.seq)}>
          {failed ? "Sil" : "Vazgeç"}
        </Button>
      </div>
    </li>
  );
}

/** Lists unsent and rejected items. Rejected items stay here until fixed or discarded. */
export function OutboxDialog({
  open,
  onClose,
  userId: _userId,
  items,
  types,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  items: OutboxItem[];
  types: ExpenseType[];
}) {
  const hasPending = items.some((i) => i.state === "pending");
  return (
    <Dialog open={open} onClose={onClose} title="Gönderilmemiş harcamalar">
      {items.length === 0 ? (
        <Notice>Bekleyen harcama yok.</Notice>
      ) : (
        <>
          {hasPending && (
            <Notice tone="warn">Bağlantı gelince otomatik gönderilir. Kayıtlar bu cihazda güvende.</Notice>
          )}
          <ul className="flex flex-col gap-2">
            {items.map((i) => (
              <ItemRow key={i.seq} item={i} types={types} />
            ))}
          </ul>
          {hasPending && (
            <Button variant="primary" onClick={() => void sync.flush()}>
              Şimdi dene
            </Button>
          )}
        </>
      )}
      <Button onClick={onClose}>Kapat</Button>
    </Dialog>
  );
}
