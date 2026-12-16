import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../src/lib/api";
import { refreshCatalog } from "../src/lib/catalogAdmin";
import { resetDbForTests } from "../src/lib/db";
import { keys, queryClient } from "../src/lib/queryClient";
import { USER } from "./helpers";

beforeEach(async () => {
  await resetDbForTests();
  queryClient.clear();
});

it("a catalogue change marks statistics, lists and the full catalogue stale", async () => {
  vi.spyOn(api, "get").mockImplementation((async (path: string) =>
    path.startsWith("/api/types") ? { types: [] } : { categories: [] }) as never);
  const affected = [[...keys.stats(USER.id), "series"], [...keys.expenses(USER.id), "list"], keys.catalogFull(USER.id)];
  for (const key of affected) queryClient.setQueryData(key, {});
  await refreshCatalog(USER.id);
  for (const key of affected) expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
});
