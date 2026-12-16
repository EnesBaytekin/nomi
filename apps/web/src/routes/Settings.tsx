import type { User } from "@nomi/shared";
import { useState } from "react";
import { useNavigate } from "react-router";
import { AccountSection } from "../features/settings/AccountSection";
import { CategoriesSection } from "../features/settings/CategoriesSection";
import { InstallSection } from "../features/settings/InstallSection";
import { TypesSection } from "../features/settings/TypesSection";
import { auth } from "../lib/auth";
import { useFullCatalog } from "../lib/catalogAdmin";
import { errorMessage } from "../lib/errors";
import { countUnsent } from "../lib/outbox";
import { queryClient } from "../lib/queryClient";
import { Button, Dialog, Notice, Page, Segmented, Spinner } from "../ui";

type Tab = "types" | "categories" | "account";

function Catalog({ user, tab }: { user: User; tab: "types" | "categories" }) {
  const q = useFullCatalog(user.id);
  if (q.isPending) return <Spinner label="Yükleniyor" />;
  if (q.isError)
    return (
      <>
        <Notice tone="error">{errorMessage(q.error)}</Notice>
        <Button onClick={() => void q.refetch()}>Yeniden dene</Button>
      </>
    );
  return tab === "types" ? (
    <TypesSection userId={user.id} catalog={q.data} />
  ) : (
    <CategoriesSection userId={user.id} catalog={q.data} />
  );
}

function Logout({ user }: { user: User }) {
  const navigate = useNavigate();
  const [unsent, setUnsent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  async function doLogout() {
    setBusy(true);
    await auth.logout();
    queryClient.clear();
    navigate("/giris", { replace: true });
  }

  async function askLogout() {
    const n = await countUnsent(user.id).catch(() => 0);
    if (n === 0) await doLogout();
    else setUnsent(n);
  }

  return (
    <>
      <Button variant="danger" onClick={() => void askLogout()} disabled={busy}>
        Çıkış yap
      </Button>
      <Dialog open={unsent !== null} onClose={() => setUnsent(null)} title="Gönderilmemiş harcamalar var">
        <Notice tone="warn">
          {unsent} harcama henüz sunucuya gönderilmedi. Çıkış yaparsanız bu cihazda saklanır ve aynı hesapla tekrar
          giriş yaptığınızda gönderilir.
        </Notice>
        <Button variant="danger" disabled={busy} onClick={() => void doLogout()}>
          Yine de çıkış yap
        </Button>
        <Button onClick={() => setUnsent(null)}>Vazgeç</Button>
      </Dialog>
    </>
  );
}

export default function Settings({ user }: { user: User }) {
  const [tab, setTab] = useState<Tab>("types");
  return (
    <Page title="Ayarlar">
      <Segmented
        label="Ayar bölümü"
        value={tab}
        onChange={setTab}
        options={[
          { value: "types", label: "Türler" },
          { value: "categories", label: "Kategoriler" },
          { value: "account", label: "Hesap" },
        ]}
      />
      {tab === "account" ? (
        <>
          <AccountSection user={user} />
          <InstallSection />
          <Logout user={user} />
        </>
      ) : (
        <Catalog user={user} tab={tab} />
      )}
    </Page>
  );
}
