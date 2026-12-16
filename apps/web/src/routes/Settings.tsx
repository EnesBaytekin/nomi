import { useState } from "react";
import { useNavigate } from "react-router";
import type { User } from "@nomi/shared";
import { auth } from "../lib/auth";
import { countUnsent } from "../lib/outbox";
import { queryClient } from "../lib/queryClient";
import { Button, Card, Dialog, Notice, Page } from "../ui";

/** Placeholder with logout. Logout warns when this user still has unsent items. */
export default function Settings({ user }: { user: User }) {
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
    <Page title="Ayarlar">
      <Card>
        <p className="text-sm text-muted">Giriş yapan</p>
        <p className="text-lg font-semibold">{user.username}</p>
      </Card>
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
    </Page>
  );
}
