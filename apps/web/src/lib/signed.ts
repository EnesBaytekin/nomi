import { formatKurus, type Direction } from "@nomi/shared";

/** Money effect of an entry as text: expense "−₺12,50", income "+₺12,50". The sign never relies on colour. */
export function signedKurus(direction: Direction, minor: number): string {
  return `${direction === "income" ? "+" : "−"}${formatKurus(Math.abs(minor))}`;
}

/** Money effect of a net amount (positive = money out): "−₺5", "+₺5", "₺0". */
export function netEffectKurus(netOutMinor: number): string {
  if (netOutMinor === 0) return formatKurus(0);
  return `${netOutMinor > 0 ? "−" : "+"}${formatKurus(Math.abs(netOutMinor))}`;
}
