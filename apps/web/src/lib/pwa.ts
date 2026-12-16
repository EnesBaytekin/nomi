import { registerSW } from "virtual:pwa-register";
import { ui } from "./uiState";

/**
 * Registers the service worker (app shell only; /api is never cached).
 * Updates are never applied automatically: the new worker waits until the user taps "Yenile",
 * and the banner is hidden while an entry is in progress.
 */
export function registerPwa(): void {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      ui.setUpdateReady(() => void updateSW(true));
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void registration.update().catch(() => undefined);
      });
    },
  });
}
