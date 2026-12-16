/** Turkish case folding: "I" and "ı", "İ" and "i" are pairs. */
export function foldName(name: string): string {
  return name.trim().toLocaleLowerCase("tr");
}

export interface NamedItem {
  id: string;
  name: string;
  archived?: boolean;
}

export type NameClash = { kind: "exact" | "similar"; other: NamedItem } | null;

/**
 * The server compares names exactly ("Yemek" and "yemek" are different), which is confusing in a list.
 * `exact` would be rejected by the server (409); `similar` differs only by letter case.
 * Archived items are included. `selfId` is excluded (renaming an item to its own name is fine).
 */
export function findNameClash(name: string, items: readonly NamedItem[], selfId?: string): NameClash {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const folded = foldName(trimmed);
  let similar: NamedItem | null = null;
  for (const it of items) {
    if (it.id === selfId) continue;
    if (it.name === trimmed) return { kind: "exact", other: it };
    if (!similar && foldName(it.name) === folded) similar = it;
  }
  return similar ? { kind: "similar", other: similar } : null;
}
