import type { User } from "@nomi/shared";
import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router";
import { useAuthState, useOutboxItems } from "../../lib/hooks";
import { ui, useUiState } from "../../lib/uiState";
import { Button, cx } from "../../ui";

const icon = "size-6";
const ICONS: Record<string, ReactNode> = {
  entry: (
    <svg viewBox="0 0 24 24" className={icon} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  ),
  history: (
    <svg viewBox="0 0 24 24" className={icon} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  ),
  stats: (
    <svg viewBox="0 0 24 24" className={icon} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M5 20V11M12 20V4M19 20v-6" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" className={icon} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </svg>
  ),
};

function UpdateBanner() {
  const { updateReady, entryDirty } = useUiState();
  // Never offered while an entry is in progress; it is only ever applied by an explicit tap.
  if (!updateReady || entryDirty) return null;
  return (
    <div role="status" className="flex items-center justify-between gap-2 bg-surface-2 px-3 py-1 text-sm">
      <span>Yeni sürüm hazır.</span>
      <Button variant="ghost" className="min-h-11" onClick={() => ui.applyUpdate()}>
        Yenile
      </Button>
    </div>
  );
}

/** Bottom navigation on mobile, sidebar from md up. */
export function Shell({ user }: { user: User }) {
  const outbox = useOutboxItems(user.id);
  const { refreshForbidden } = useAuthState();
  const attention = outbox.some((i) => i.state === "failed") ? "danger" : outbox.length > 0 ? "warn" : null;
  const items = [
    { to: "/", label: "Giriş", icon: ICONS.entry, end: true },
    { to: "/gecmis", label: "Geçmiş", icon: ICONS.history },
    { to: "/istatistik", label: "İstatistik", icon: ICONS.stats },
    { to: "/ayarlar", label: "Ayarlar", icon: ICONS.settings },
  ];
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <main className="min-h-0 flex-1 overflow-y-auto md:order-2">
        <Outlet />
      </main>
      <div className="shrink-0 md:order-1 md:w-52">
        {refreshForbidden && (
          <p role="alert" className="bg-warn-bg px-3 py-2 text-sm text-warn">
            Bu adres reddedildi. Bir vekil sunucu Host başlığını değiştiriyor olabilir; sunucuda PUBLIC_ORIGIN ayarlanabilir.
          </p>
        )}
        <UpdateBanner />
        <nav
          aria-label="Ana gezinme"
          className="flex h-14 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] box-content md:box-border md:h-full md:flex-col md:gap-1 md:border-t-0 md:border-r md:p-3"
        >
          <p className="hidden px-3 py-2 text-xl font-bold md:block">nomi</p>
          {items.map((it) => (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.end}
              className={({ isActive }) =>
                cx(
                  "relative flex flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium md:flex-none md:flex-row md:justify-start md:gap-3 md:rounded-xl md:px-3 md:py-3 md:text-base",
                  isActive ? "text-accent md:bg-surface-2" : "text-muted",
                )
              }
            >
              <span className="relative">
                {it.icon}
                {it.to === "/" && attention && (
                  <span
                    aria-label="Gönderilmemiş kayıt var"
                    className={cx(
                      "absolute -top-0.5 -right-1 size-2.5 rounded-full",
                      attention === "danger" ? "bg-danger" : "bg-warn",
                    )}
                  />
                )}
              </span>
              {it.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
