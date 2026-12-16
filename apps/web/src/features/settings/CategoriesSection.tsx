import type { Category, CategoryKind } from "@nomi/shared";
import { useState, type FormEvent } from "react";
import { catalogApi, type FullCatalog } from "../../lib/catalogAdmin";
import { ApiError, errorMessage } from "../../lib/errors";
import { findNameClash } from "../../lib/names";
import { Button, Dialog, Notice, Segmented, TextField } from "../../ui";
import { DialogActions, IconButton, MoveButtons, SectionCard, moved } from "./common";

const COLORS = ["#e76f51", "#f4a261", "#e9c46a", "#2a9d8f", "#4cc9f0", "#4361ee", "#7b2cbf", "#d63384", "#8d99ae", "#6a994e"];
const KIND_LABEL: Record<CategoryKind, string> = { spending: "Harcama", investment: "Yatırım", income: "Gelir" };
const KIND_HELP: Record<CategoryKind, string> = {
  spending: "Harcama kategorileri gider olarak sayılır; bu türlere girilen gelir (iade) gideri azaltır.",
  investment: "Yatırım kategorileri (altın, borsa gibi) harcama toplamlarına ve karşılaştırmalara dahil edilmez; ayrı raporlanır.",
  income: "Gelir kategorileri (ek gelir gibi) harcama ve yatırımdan ayrı raporlanır; yalnızca gelir girilir.",
};

type Editing = { mode: "create" } | { mode: "edit"; category: Category } | null;

export function CategoriesSection({ userId, catalog }: { userId: string; catalog: FullCatalog }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const categories = [...catalog.categories].sort((a, b) => a.sortOrder - b.sortOrder);

  async function move(index: number, delta: -1 | 1) {
    setBusy(true);
    setNotice(null);
    try {
      await catalogApi.reorder(
        userId,
        "categories",
        categories,
        moved(categories, index, delta).map((c) => c.id),
      );
    } catch (e) {
      setNotice({ tone: "error", text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard title="Kategoriler" hint="Türler kategorilere bağlıdır; istatistikler kategori renkleriyle gösterilir.">
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <Button variant="primary" onClick={() => setEditing({ mode: "create" })} disabled={busy}>
        Kategori ekle
      </Button>
      <ul className="flex flex-col divide-y divide-border" aria-label="Kategoriler">
        {categories.map((c, i) => {
          const count = catalog.types.filter((t) => t.categoryId === c.id).length;
          return (
            <li key={c.id} className="flex items-center gap-1 py-1">
              <span aria-hidden="true" className="mx-2 size-5 shrink-0 rounded-full" style={{ background: c.color }} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{c.name}</p>
                <p className="truncate text-xs text-muted">
                  {KIND_LABEL[c.kind]} · {count} tür
                </p>
              </div>
              <MoveButtons name={c.name} index={i} count={categories.length} disabled={busy} onMove={(d) => void move(i, d)} />
              <IconButton label={`${c.name} düzenle`} disabled={busy} onClick={() => setEditing({ mode: "edit", category: c })}>
                <span aria-hidden="true">✎</span>
              </IconButton>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.mode === "edit" ? "Kategoriyi düzenle" : "Yeni kategori"}
      >
        {editing && (
          <CategoryForm
            key={editing.mode === "edit" ? editing.category.id : "new"}
            userId={userId}
            catalog={catalog}
            category={editing.mode === "edit" ? editing.category : null}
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

function CategoryForm({
  userId,
  catalog,
  category,
  onDone,
  onCancel,
}: {
  userId: string;
  catalog: FullCatalog;
  category: Category | null;
  onDone: (notice: string | null) => void;
  onCancel: () => void;
}) {
  const used = new Set(catalog.categories.map((c) => c.color.toLowerCase()));
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState(category?.color ?? COLORS.find((c) => !used.has(c)) ?? COLORS[0]!);
  const [kind, setKind] = useState<CategoryKind>(category?.kind ?? "spending");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const mine = category ? catalog.types.filter((t) => t.categoryId === category.id) : [];
  const archivedCount = mine.filter((t) => t.archivedAt !== null).length;
  const clash = findNameClash(name, catalog.categories, category?.id);
  const valid = name.trim().length > 0 && clash?.kind !== "exact";

  async function run(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    try {
      onDone(await fn());
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === "CATEGORY_NOT_EMPTY"
          ? "Bu kategoride hâlâ tür var (arşivlenmiş türler de sayılır). Önce türleri başka kategoriye taşıyın."
          : errorMessage(e),
      );
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    void run(async () => {
      if (category) {
        await catalogApi.updateCategory(userId, category.id, { name: name.trim(), color, kind });
        return "Kaydedildi.";
      }
      await catalogApi.createCategory(userId, { name: name.trim(), color, kind });
      return `“${name.trim()}” kategorisi eklendi.`;
    });
  }

  if (category && confirmDelete) {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="warn">“{category.name}” kategorisi kalıcı olarak silinsin mi?</Notice>
        {error && <Notice tone="error">{error}</Notice>}
        <DialogActions>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await catalogApi.deleteCategory(userId, category.id);
                return `“${category.name}” kategorisi silindi.`;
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
            ? `“${clash.other.name}” adında bir kategori zaten var. Farklı bir ad seçin.`
            : `Benzer bir kategori var: “${clash.other.name}”. Büyük/küçük harf dışında aynı adlar karışabilir; yine de kaydedebilirsiniz.`}
        </Notice>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-muted" id="color-label">
          Renk
        </span>
        <div role="radiogroup" aria-labelledby="color-label" className="flex flex-wrap items-center gap-2">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color.toLowerCase() === c}
              aria-label={`Renk ${c}`}
              onClick={() => setColor(c)}
              className={`size-9 rounded-full border-2 ${color.toLowerCase() === c ? "border-fg" : "border-transparent"}`}
              style={{ background: c }}
            />
          ))}
          <input
            type="color"
            aria-label="Özel renk seç"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="size-9 rounded-full border border-border bg-transparent p-0"
          />
          <span className="text-xs text-muted">Özel</span>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-muted">Tür</span>
        <Segmented
          label="Kategori türü"
          value={kind}
          onChange={setKind}
          options={[
            { value: "spending", label: "Harcama" },
            { value: "investment", label: "Yatırım" },
            { value: "income", label: "Gelir" },
          ]}
        />
        <p className="text-sm text-muted">{KIND_HELP[kind]}</p>
        {category && kind !== category.kind && (
          <Notice tone="warn">
            Dikkat: “{category.name}” kategorisindeki geçmiş kayıtlar da yeni türe göre sayılır. {KIND_LABEL[category.kind]}{" "}
            → {KIND_LABEL[kind]} değişince geçmiş ayların toplamları, karşılaştırmalar ve “Maaşım nereye gitti” sonuçları değişir.
            {kind === "income" && " Gelir kategorilerinde giderler girilemez; gelir ekranında bu kategori ilk sırada görünür."}
          </Notice>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      <DialogActions>
        <Button type="submit" variant="primary" disabled={!valid || busy}>
          {clash ? "Yine de kaydet" : "Kaydet"}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Vazgeç
        </Button>
        {category && (
          <div className="flex flex-col gap-1 border-t border-border pt-2">
            {mine.length > 0 ? (
              <p className="text-sm text-muted" role="status">
                Bu kategori silinemez: içinde {mine.length} tür var
                {archivedCount > 0 ? ` (${archivedCount} tanesi arşivlenmiş; arşivlenmiş türler de sayılır)` : ""}. Silmek için
                önce türleri başka kategoriye taşıyın.
              </p>
            ) : (
              <p className="text-sm text-muted">Kategori boş olduğu için silinebilir.</p>
            )}
            <Button variant="danger" disabled={busy || mine.length > 0} onClick={() => setConfirmDelete(true)}>
              Kategoriyi sil
            </Button>
          </div>
        )}
      </DialogActions>
    </form>
  );
}
