import type { ReactNode } from "react";
import { cx } from "./cx";

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error"; children: ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "rounded-xl px-3 py-2 text-sm",
        tone === "info" && "bg-surface-2 text-fg",
        tone === "warn" && "bg-warn-bg text-warn",
        tone === "error" && "border border-danger text-danger",
      )}
    >
      {children}
    </p>
  );
}

export function Spinner({ label = "Yükleniyor" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex justify-center p-6">
      <div className="size-6 animate-spin rounded-full border-2 border-border border-t-accent" />
    </div>
  );
}
