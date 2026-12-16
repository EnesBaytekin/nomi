import type { Direction } from "@nomi/shared";

/** Filters of the history screen, mirrored in the URL: bas, bit, tur, kat, yon (gider|gelir). */
export interface HistoryFilters {
  /** Local date or "" (open). */
  from: string;
  to: string;
  direction: Direction | null;
  typeIds: string[];
  categoryIds: string[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID_LIST_MAX = 100;

function csv(v: string | null): string[] {
  return v
    ? v
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, ID_LIST_MAX)
    : [];
}

function date(v: string | null): string {
  return v && DATE.test(v) ? v : "";
}

export function parseFilters(params: URLSearchParams): HistoryFilters {
  let from = date(params.get("bas"));
  let to = date(params.get("bit"));
  if (from && to && from > to) [from, to] = [to, from];
  const yon = params.get("yon");
  return {
    from,
    to,
    direction: yon === "gider" ? "expense" : yon === "gelir" ? "income" : null,
    typeIds: csv(params.get("tur")),
    categoryIds: csv(params.get("kat")),
  };
}

/** Only non-default values are written, so the plain page has a clean URL. */
export function filtersToParams(f: HistoryFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.from) p.set("bas", f.from);
  if (f.to) p.set("bit", f.to);
  if (f.direction) p.set("yon", f.direction === "income" ? "gelir" : "gider");
  if (f.categoryIds.length) p.set("kat", f.categoryIds.join(","));
  if (f.typeIds.length) p.set("tur", f.typeIds.join(","));
  return p;
}

export function hasAnyFilter(f: HistoryFilters): boolean {
  return !!f.from || !!f.to || f.direction !== null || f.typeIds.length > 0 || f.categoryIds.length > 0;
}

/** Stable string for query keys. */
export function filtersKey(f: HistoryFilters): string {
  return filtersToParams(f).toString();
}

/** Redirect target for the old /istatistik?sekme=harcamalar&... URLs: the same filters, nothing else. */
export function legacyHistoryPath(search: string): string | null {
  const p = new URLSearchParams(search);
  if (p.get("sekme") !== "harcamalar") return null;
  const q = filtersToParams(parseFilters(p)).toString();
  return q ? `/gecmis?${q}` : "/gecmis";
}
