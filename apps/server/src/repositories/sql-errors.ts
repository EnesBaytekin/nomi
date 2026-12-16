/** True when `err` (or anything in its cause chain) is a SQLite UNIQUE / PRIMARY KEY violation. */
export function isUniqueViolation(err: unknown): boolean {
  for (let cur: unknown = err, depth = 0; cur && typeof cur === "object" && depth < 5; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}
