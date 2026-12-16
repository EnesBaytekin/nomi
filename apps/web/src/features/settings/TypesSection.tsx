import type { Category, CategoryKind, ExpenseType } from "@nomi/shared";
import { useState, type FormEvent } from "react";
import { catalogApi, type FullCatalog } from "../../lib/catalogAdmin";
import { errorMessage } from "../../lib/errors";
import { findNameClash } from "../../lib/names";
import { Button, Dialog, Notice, TextField } from "../../ui";
import { DialogActions, IconButton, MoveButtons, SecondaryRow, SectionCard, moved } from "./common";

const MOVE_KIND_NOTE: Record<CategoryKind, string> = {
  spending: "Yeni kategori harcamadır: bu kayıtlar harcama toplamlarına girer.",
  investment: "Yeni kategori yatırımdır: bu kayıtlar harcama toplamlarından çıkar.",
  income: "Yeni kategori gelirdir: bu kayıtlar harcama toplamlarından çıkar, gelir olarak sayılır.",
};

const EMOJI = [
  "🍽️", "🍔", "🍕", "☕", "🛒", "🍫", "🚌", "🚕", "⛽", "✈️", "🏨", "🏠",
  "💡", "📱", "💻", "🤖", "🖥️", "🎮", "🎬", "🎁", "👕", "💊", "💈", "🐶",
  "📚", "🎓", "🏋️", "🧾", "💰", "📈", "🪙", "🏷️",
];

type Editing = { mode: "create" } | { mode: "edit"; type: ExpenseType } | null;

export function TypesSection({ userId, catalog }: { userId: string; catalog: FullCatalog }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const active = catalog.types.filter((t) => t.archivedAt === null).sort((a, b) => a.sortOrder - b.sortOrder);
  const archived = catalog.types.filter((t) => t.archivedAt !== null);
  const categoryOf = new Map(catalog.categories.map((c) => [c.id, c]));

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice({ tone: "error", text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const move = (index: number, delta: -1 | 1) =>
    run(() =>
      catalogApi.reorder(
        userId,
        "types",
        active,
        moved(active, index, delta).map((t) => t.id),
      ),
    );

  const restore = (t: ExpenseType) =>
    run(async () => {
      const next = active.reduce((m, x) => Math.max(m, x.sortOrder), -1) + 1;
      await catalogApi.updateType(userId, t.id, { archived: false, sortOrder: next });
      setNotice({ tone: "info", text: `“${t.name}” geri yüklendi; giriş ekranının sonunda görünür.` });
    });

  return (
    <SectionCard
      title="Türler"
      hint="Sıra, giriş ekranındaki sırayla aynıdır. Okları kullanarak değiştirin."
    >
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {catalog.categories.length === 0 ? (
        <Notice>Tür eklemek için önce bir kategori oluşturun.</Notice>
      ) : (
        <Button variant="primary" onClick={() => setEditing({ mode: "create" })} disabled={busy}>
          Tür ekle
        </Button>
      )}
      <ul className="flex flex-col divide-y divide-border" aria-label="Aktif türler">
        {active.map((t, i) => (
          <li key={t.id} className="flex items-center gap-1 py-1">
            <span aria-hidden="true" className="w-8 shrink-0 text-center text-2xl">
              {t.icon}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{t.name}</p>
              <p className="flex items-center gap-1 truncate text-xs text-muted">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 shrink-0 rounded-full"
                  style={{ background: categoryOf.get(t.categoryId)?.color }}
                />
                <span className="truncate">{categoryOf.get(t.categoryId)?.name ?? "—"}</span>
              </p>
            </div>
            <MoveButtons name={t.name} index={i} count={active.length} disabled={busy} onMove={(d) => void move(i, d)} />
            <IconButton label={`${t.name} düzenle`} disabled={busy} onClick={() => setEditing({ mode: "edit", type: t })}>
              <span aria-hidden="true">✎</span>
            </IconButton>
          </li>
        ))}
      </ul>
      {active.length === 0 && catalog.categories.length > 0 && <p className="text-sm text-muted">Aktif tür yok.</p>}

      {archived.length > 0 && (
        <div className="border-t border-border pt-2">
          <Button variant="ghost" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "Arşivlenenleri gizle" : `Arşivlenmiş türler (${archived.length})`}
          </Button>
          {showArchived && (
            <ul className="flex flex-col divide-y divide-border" aria-label="Arşivlenmiş türler">
              {archived.map((t) => (
                <li key={t.id} className="flex items-center gap-2 py-1">
                  <span aria-hidden="true" className="w-8 shrink-0 text-center text-2xl opacity-60">
                    {t.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-muted">{t.name}</p>
                    <p className="truncate text-xs text-muted">{categoryOf.get(t.categoryId)?.name ?? "—"}</p>
                  </div>
                  <Button disabled={busy} onClick={() => void restore(t)} aria-label={`${t.name} geri yükle`}>
                    Geri yükle
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.mode === "edit" ? "Türü düzenle" : "Yeni tür"}
      >
        {editing && (
          <TypeForm
            key={editing.mode === "edit" ? editing.type.id : "new"}
            userId={userId}
            catalog={catalog}
            type={editing.mode === "edit" ? editing.type : null}
            onDone={(text) => {
              setEditing(null);
              if (text) setNotice({ tone: "info", text });
            }}
            onCancel={() => setEditing(null)}
          />
        )}
      </Dialog>
    </SectionCard>
  );
}

function TypeForm({
  userId,
  catalog,
  type,
  onDone,
  onCancel,
}: {
  userId: string;
  catalog: FullCatalog;
  type: ExpenseType | null;
  onDone: (notice: string | null) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(type?.name ?? "");
  const [icon, setIcon] = useState(type?.icon ?? "🏷️");
  const [categoryId, setCategoryId] = useState(type?.categoryId ?? catalog.categories[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const categories: Category[] = catalog.categories;
  const target = categories.find((c) => c.id === categoryId);
  const from = categories.find((c) => c.id === type?.categoryId);
  const moving = type !== null && categoryId !== type.categoryId;
  const clash = findNameClash(
    name,
    catalog.types.map((t) => ({ id: t.id, name: t.name, archived: t.archivedAt !== null })),
    type?.id,
  );
  const trimmedName = name.trim();
  const valid = trimmedName.length > 0 && icon.trim().length > 0 && categoryId !== "" && clash?.kind !== "exact";

  async function run(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    try {
      onDone(await fn());
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    void run(async () => {
      if (type) {
        await catalogApi.updateType(userId, type.id, { name: trimmedName, icon: icon.trim(), categoryId });
        return moving ? `“${trimmedName}” ${target?.name ?? ""} kategorisine taşındı; geçmiş kayıtlar da onunla taşındı.` : "Kaydedildi.";
      }
      await catalogApi.createType(userId, { name: trimmedName, icon: icon.trim(), categoryId });
      return `“${trimmedName}” eklendi; giriş ekranının sonunda görünür.`;
    });
  }

  if (type && confirmDelete) {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="warn">
          “{type.name}” silinsin mi? Bu türde hiç kayıt yoksa kalıcı olarak silinir. Kayıt varsa geçmişin bozulmaması için
          silinmez, arşivlenir (listeden ve giriş ekranından kalkar, Arşivlenmiş türler bölümünden geri yüklenebilir).
        </Notice>
        {error && <Notice tone="error">{error}</Notice>}
        <DialogActions>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await catalogApi.deleteType(userId, type.id);
                return result === "deleted"
                  ? `“${type.name}” silindi.`
                  : `“${type.name}” silinmedi, arşivlendi: bu türde kayıtlar var. Geri yükleyebilirsiniz.`;
              })
            }
          >
            Evet, sil
          </Button>
          <Button onClick={() => setConfirmDelete(false)} disabled={busy}>
            Vazgeç
          </Button>
        </DialogActions>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <TextField label="Ad" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoComplete="off" required />
      {clash && (
        <Notice tone={clash.kind === "exact" ? "error" : "warn"}>
          {clash.kind === "exact"
            ? `“${clash.other.name}” adında bir tür zaten var${clash.other.archived ? " (arşivlenmiş)" : ""}. Farklı bir ad seçin.`
            : `Benzer bir tür var: “${clash.other.name}”${clash.other.archived ? " (arşivlenmiş)" : ""}. Büyük/küçük harf dışında aynı adlar karışabilir; yine de kaydedebilirsiniz.`}
        </Notice>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor="type-category" className="text-sm font-medium text-muted">
          Kategori
        </label>
        <select
          id="type-category"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base text-fg"
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {moving && (
        <Notice tone="warn">
          Dikkat: “{type.name}” türündeki geçmiş kayıtlar da “{from?.name}” kategorisinden “{target?.name}” kategorisine
          geçer. Geçmiş aylardaki kategori toplamları ve istatistikler buna göre değişir.
          {from?.kind !== target?.kind && ` ${MOVE_KIND_NOTE[target?.kind ?? "spending"]}`}
        </Notice>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-muted" id="icon-label">
          Simge
        </span>
        <div role="radiogroup" aria-labelledby="icon-label" className="grid grid-cols-8 gap-1">
          {EMOJI.map((e) => (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={icon === e}
              aria-label={e}
              onClick={() => setIcon(e)}
              className={`aspect-square min-h-9 rounded-lg text-xl ${icon === e ? "bg-accent/25 outline-2 outline-accent" : "active:bg-surface-2"}`}
            >
              {e}
            </button>
          ))}
        </div>
        <TextField
          label="Ya da kendi simgenizi yazın"
          value={icon}
          maxLength={16}
          onChange={(e) => setIcon(e.target.value)}
          autoComplete="off"
        />
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      <DialogActions>
        <Button type="submit" variant="primary" disabled={!valid || busy}>
          {moving ? "Taşı ve kaydet" : clash ? "Yine de kaydet" : "Kaydet"}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Vazgeç
        </Button>
        {type && (
          <SecondaryRow>
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await catalogApi.updateType(userId, type.id, { archived: true });
                  return `“${type.name}” arşivlendi. Giriş ekranından kalktı, geçmiş kayıtlar korunur.`;
                })
              }
            >
              Arşivle
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Sil
            </Button>
          </SecondaryRow>
        )}
      </DialogActions>
    </form>
  );
}
