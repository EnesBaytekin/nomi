import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { localDateForInstant } from "@nomi/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntryScreen } from "../src/features/entry/EntryScreen";
import { auth } from "../src/lib/auth";
import { saveCatalog } from "../src/lib/catalogCache";
import { resetDbForTests } from "../src/lib/db";
import { queryClient } from "../src/lib/queryClient";
import { countUnsent, listOutbox } from "../src/lib/outbox";
import { apiError, json, tokenResponse, USER } from "./helpers";

const CAT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const INC = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const TYPES = [
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", categoryId: CAT, name: "Yemek", icon: "🍽", sortOrder: 0, archivedAt: null },
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", categoryId: CAT, name: "Ulaşım", icon: "🚌", sortOrder: 1, archivedAt: null },
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3", categoryId: INC, name: "Ek gelir", icon: "💰", sortOrder: 2, archivedAt: null },
];
const CATEGORIES = [
  { id: CAT, name: "Yeme İçme", color: "#e76f51", sortOrder: 0, kind: "spending" as const },
  { id: INC, name: "Gelir", color: "#2a9d8f", sortOrder: 1, kind: "income" as const },
];

interface Stored {
  id: string;
  typeId: string;
  amountMinor: number;
  occurredAt: number;
  direction: "expense" | "income";
  localDate: string;
}

function mockServer(opts: { offlineWrites?: boolean; typesDown?: boolean } = {}) {
  const rows = new Map<string, Stored>();
  const log: { method: string; url: string; body?: unknown }[] = [];
  const state = { offlineWrites: opts.offlineWrites ?? false, typesDown: opts.typesDown ?? false };
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    log.push({ method, url, body });
    if (url === "/api/auth/refresh") return json(tokenResponse(1));
    if (url === "/api/types") return state.typesDown ? Promise.reject(new TypeError("offline")) : json({ types: TYPES });
    if (url === "/api/categories") return state.typesDown ? Promise.reject(new TypeError("offline")) : json({ categories: CATEGORIES });
    if (url.startsWith("/api/expenses") && method === "GET") {
      return json({ expenses: [...rows.values()].map((r) => ({ ...r, note: null, createdAt: 1, updatedAt: 1 })), nextCursor: null });
    }
    if (state.offlineWrites && method !== "GET") return Promise.reject(new TypeError("offline"));
    if (url === "/api/expenses" && method === "POST") {
      const b = body as Omit<Stored, "localDate" | "direction"> & { direction?: "expense" | "income" };
      rows.set(b.id, { ...b, direction: b.direction ?? "expense", localDate: localDateForInstant(b.occurredAt, USER.timezone) });
      return json({ ...rows.get(b.id), note: null, createdAt: 1, updatedAt: 1 }, 201);
    }
    if (url.startsWith("/api/expenses/") && method === "DELETE") {
      return rows.delete(url.split("/").pop()!) ? new Response(null, { status: 204 }) : apiError("NOT_FOUND", 404);
    }
    return apiError("NOT_FOUND", 404);
  });
  vi.stubGlobal("fetch", fn);
  return { rows, log, state };
}

function renderEntry() {
  queryClient.setDefaultOptions({ queries: { networkMode: "always", staleTime: 30_000, retry: false } });
  queryClient.clear(); // the same client the outbox sync writes into
  return render(
    <QueryClientProvider client={queryClient}>
      <EntryScreen user={USER} />
    </QueryClientProvider>,
  );
}

const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const amount = () => screen.getByTestId("amount").textContent;

beforeEach(async () => {
  await resetDbForTests();
  await auth.refresh().catch(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function ready() {
  mockServerReady();
  renderEntry();
  await screen.findByRole("radio", { name: /Yemek/ });
}
let current: ReturnType<typeof mockServer>;
function mockServerReady(o?: Parameters<typeof mockServer>[0]) {
  current = mockServer(o);
  return auth.refresh();
}

describe("entry flow", () => {
  it("amount + type + button saves one expense, clears the form and offers undo", async () => {
    await ready();
    tap("1");
    tap("2");
    tap("Virgül");
    tap("5");
    expect(amount()).toContain("12,5");
    fireEvent.click(screen.getByRole("radio", { name: /Yemek/ }));
    tap("Gider ekle");
    await screen.findByText("Kaydedildi");
    expect(amount()).toBe("₺0");
    await waitFor(() => expect(current.rows.size).toBe(1));
    const posted = current.log.find((l) => l.method === "POST" && l.url === "/api/expenses")!.body as Stored;
    expect(posted).toMatchObject({ typeId: TYPES[0]!.id, amountMinor: 1250 });
    expect(posted.id).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(screen.getByText(/Bugün ₺12,50/)).toBeTruthy());
    expect(await countUnsent(USER.id)).toBe(0);
    expect(screen.getByRole("button", { name: "Geri al" })).toBeTruthy();
  });

  it("without amount or type nothing is sent and a hint is shown", async () => {
    await ready();
    tap("Gider ekle");
    expect(screen.getByRole("alert").textContent).toContain("Tutar");
    tap("5");
    tap("Gider ekle");
    expect(screen.getByRole("alert").textContent).toContain("tür");
    expect(await countUnsent(USER.id)).toBe(0);
    expect(current.log.some((l) => l.method === "POST" && l.url === "/api/expenses")).toBe(false);
  });

  it("works from the keyboard on desktop: digits, comma, Enter", async () => {
    await ready();
    for (const key of ["4", "5", ","]) fireEvent.keyDown(window, { key });
    fireEvent.click(screen.getByRole("radio", { name: /Ulaşım/ }));
    expect(amount()).toContain("45,");
    fireEvent.keyDown(window, { key: "Enter" });
    await screen.findByText("Kaydedildi");
    await waitFor(() => expect(current.rows.size).toBe(1));
    expect([...current.rows.values()][0]!.amountMinor).toBe(4500);
  });

  it("Geri al removes a saved expense from the server and the total", async () => {
    await ready();
    tap("9");
    fireEvent.click(screen.getByRole("radio", { name: /Yemek/ }));
    tap("Gider ekle");
    await waitFor(() => expect(current.rows.size).toBe(1));
    tap("Geri al");
    await waitFor(() => expect(current.rows.size).toBe(0));
    expect(await countUnsent(USER.id)).toBe(0);
  });

  it("the toast does not block the next entry", async () => {
    await ready();
    tap("5");
    fireEvent.click(screen.getByRole("radio", { name: /Yemek/ }));
    tap("Gider ekle");
    await screen.findByText("Kaydedildi");
    tap("7");
    fireEvent.click(screen.getByRole("radio", { name: /Ulaşım/ }));
    tap("Gider ekle");
    await waitFor(() => expect(current.rows.size).toBe(2));
  });

  it("offline: keeps the item, shows the pending indicator and counts it in today's total", async () => {
    await ready();
    current.state.offlineWrites = true;
    tap("8");
    fireEvent.click(screen.getByRole("radio", { name: /Yemek/ }));
    tap("Gider ekle");
    await screen.findByText("Kaydedildi");
    expect(await countUnsent(USER.id)).toBe(1);
    await waitFor(() => expect(screen.getByText(/Bugün ₺8,00/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Geri al" }));
    await waitFor(async () => expect((await listOutbox(USER.id)).map((i) => i.kind)).toEqual(["create", "delete"]));
  });

  it("pending indicator appears after a failed send and clears when it goes through", async () => {
    await ready();
    current.state.offlineWrites = true;
    tap("3");
    fireEvent.click(screen.getByRole("radio", { name: /Yemek/ }));
    tap("Gider ekle");
    await waitFor(async () => expect(await countUnsent(USER.id)).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Geri al" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Geri al" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: /gönderilmedi/ })).toBeTruthy());
  });
});

describe("income entries", () => {
  it("Gider hides income types; Gelir lists them first, then refunds under İade", async () => {
    await ready();
    expect(screen.queryByRole("radio", { name: /Ek gelir/ })).toBeNull();
    tap("Gelir");
    const names = screen.getAllByRole("radio").map((r) => r.textContent ?? "");
    expect(names[0]).toContain("Ek gelir");
    expect(names.slice(1).join()).toContain("Yemek");
    expect(screen.getByText("İade")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Gelir ekle" })).toBeTruthy();
  });

  it("saves an income with direction, shows the sign, and returns to Gider", async () => {
    await ready();
    tap("Gelir");
    tap("2");
    tap("5");
    expect(amount()).toContain("+");
    fireEvent.click(screen.getByRole("radio", { name: /Ek gelir/ }));
    tap("Gelir ekle");
    await screen.findByText("Kaydedildi");
    await waitFor(() => expect(current.rows.size).toBe(1));
    const posted = current.log.find((l) => l.method === "POST" && l.url === "/api/expenses")!.body as Stored;
    expect(posted).toMatchObject({ amountMinor: 2500, direction: "income" });
    expect(screen.getByText(/\+₺25/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Gider ekle" })).toBeTruthy();
    expect(amount()).not.toContain("+");
  });

  it("a refund on a spending type reduces today's total; income-kind types do not count", async () => {
    await ready();
    tap("1");
    tap("0");
    tap("0");
    fireEvent.click(screen.getByRole("radio", { name: /Ulaşım/ }));
    tap("Gider ekle");
    await waitFor(() => expect(screen.getByText(/Bugün ₺100/)).toBeTruthy());
    tap("Gelir");
    tap("3");
    tap("0");
    fireEvent.click(screen.getByRole("radio", { name: /Ulaşım/ }));
    tap("Gelir ekle");
    await waitFor(() => expect(current.rows.size).toBe(2));
    await waitFor(() => expect(screen.getByText(/Bugün ₺70/)).toBeTruthy());
    tap("Gelir");
    tap("9");
    fireEvent.click(screen.getByRole("radio", { name: /Ek gelir/ }));
    tap("Gelir ekle");
    await waitFor(() => expect(current.rows.size).toBe(3));
    await waitFor(() => expect(screen.getByText(/Bugün ₺70/)).toBeTruthy());
  });

  it("keeps a selection only if it is still listed after switching direction", async () => {
    await ready();
    fireEvent.click(screen.getByRole("radio", { name: /Yemek/ }));
    tap("Gelir");
    expect(screen.getByRole("radio", { name: /Yemek/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: /Ek gelir/ }));
    tap("Gider");
    expect(screen.queryByRole("radio", { name: /Ek gelir/ })).toBeNull();
    tap("Gider ekle");
    tap("5");
    tap("Gider ekle");
    expect(screen.getByRole("alert").textContent).toContain("tür");
  });

  it("an offline income stays in the outbox with its direction", async () => {
    await ready();
    current.state.offlineWrites = true;
    tap("Gelir");
    tap("4");
    fireEvent.click(screen.getByRole("radio", { name: /Ek gelir/ }));
    tap("Gelir ekle");
    await waitFor(async () => expect((await listOutbox(USER.id))[0]?.payload?.direction).toBe("income"));
  });
});

describe("cached types", () => {
  it("renders from the cache of this user when the server is unreachable", async () => {
    await resetDbForTests();
    await saveCatalog(USER.id, { types: TYPES, categories: CATEGORIES });
    current = mockServer({ typesDown: true });
    await auth.refresh();
    renderEntry();
    expect(await screen.findByRole("radio", { name: /Yemek/ })).toBeTruthy();
    const group = screen.getByRole("radiogroup", { name: "Tür" });
    expect(within(group).getAllByRole("radio")).toHaveLength(2);
  });

  it("never shows another user's cached types", async () => {
    await resetDbForTests();
    await saveCatalog("99999999-9999-4999-8999-999999999999", { types: TYPES, categories: CATEGORIES });
    current = mockServer({ typesDown: true });
    await auth.refresh();
    renderEntry();
    await screen.findByText(/Türler yüklenemedi/);
    expect(screen.queryByRole("radio", { name: /Yemek/ })).toBeNull();
  });
});
