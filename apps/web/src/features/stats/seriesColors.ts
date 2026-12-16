/** Slots of the validated categorical palette (CSS custom properties --series-N, light and dark in index.css). */
export const SERIES_SLOTS = 5;

export interface SlotStyle {
  color: string;
  dash: string | undefined;
  /** 0..4: shape index used for the marker, so colour is never the only cue. */
  shape: number;
}

const DASHES: (string | undefined)[] = [undefined, "7 4", "2 3", "10 3 2 3", "4 4"];

export function slotStyle(slot: number): SlotStyle {
  const s = ((slot % SERIES_SLOTS) + SERIES_SLOTS) % SERIES_SLOTS;
  return { color: `var(--series-${s + 1})`, dash: DASHES[s], shape: s };
}

export interface Selected {
  id: string;
  slot: number;
}

/** Adds an id with the lowest free slot, so existing series keep their colour. Ignores a 6th pick. */
export function addSelected(list: readonly Selected[], id: string): Selected[] {
  if (list.some((s) => s.id === id) || list.length >= SERIES_SLOTS) return [...list];
  const used = new Set(list.map((s) => s.slot));
  let slot = 0;
  while (used.has(slot)) slot++;
  return [...list, { id, slot }];
}

export function removeSelected(list: readonly Selected[], id: string): Selected[] {
  return list.filter((s) => s.id !== id);
}
