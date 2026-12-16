import { useState } from "react";
import { isStandalone, promptInstall, useInstall } from "../../lib/install";
import { Button, Notice } from "../../ui";
import { SectionCard } from "./common";

/** "Ana ekrana ekle". Hidden when the app already runs standalone or was just installed. */
export function InstallSection() {
  const { canPrompt, installed } = useInstall();
  const [result, setResult] = useState<string | null>(null);
  if (isStandalone() || installed) return null;

  return (
    <SectionCard title="Ana ekrana ekle" hint="Uygulama gibi tam ekran açılır, ana ekranda simgesi olur.">
      {canPrompt ? (
        <Button
          variant="primary"
          onClick={() =>
            void promptInstall().then((r) => setResult(r === "accepted" ? "Ekleniyor…" : r === "dismissed" ? "Eklenmedi." : null))
          }
        >
          Ana ekrana ekle
        </Button>
      ) : (
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Android’de Chrome ile bu sayfayı açın.</li>
          <li>Sağ üstteki ⋮ menüsüne dokunun.</li>
          <li>“Ana ekrana ekle” ya da “Uygulamayı yükle” seçeneğini seçin.</li>
        </ol>
      )}
      {result && <Notice>{result}</Notice>}
    </SectionCard>
  );
}
