import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { verifyPassword } from "../src/auth/password.js";
import { CliError, runCli } from "../src/cli/commands.js";
import { readPasswordFromStream } from "../src/cli/prompt.js";
import { createFixedClock } from "../src/clock.js";
import { categories, expenseTypes, sessions, users } from "../src/db/schema.js";
import { SEED_CATALOG } from "../src/db/seed.js";
import { Readable } from "node:stream";
import { PASSWORD, createAuthApp } from "./auth-helpers.js";
import { createTestDb } from "./helpers.js";

function setup(password = PASSWORD) {
  const db = createTestDb();
  const clock = createFixedClock(1_800_000_000_000);
  const lines: string[] = [];
  const run = (...argv: string[]) => runCli(argv, { db: db.db, clock, readPassword: async () => password, out: (l) => lines.push(l) });
  return { db, clock, lines, run };
}

describe("cli", () => {
  it("user create seeds default categories and types and the password works", async () => {
    const { db, run } = setup();
    await run("user", "create", "enes");
    const user = db.db.select().from(users).get()!;
    expect(user.username).toBe("enes");
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(user.passwordHash, PASSWORD)).toBe(true);
    const cats = db.db.select().from(categories).where(eq(categories.userId, user.id)).all();
    const types = db.db.select().from(expenseTypes).where(eq(expenseTypes.userId, user.id)).all();
    expect(cats).toHaveLength(SEED_CATALOG.length);
    expect(types).toHaveLength(SEED_CATALOG.reduce((n, c) => n + c.types.length, 0));
  });

  it("rejects duplicates (case-insensitive), short passwords and bad usernames without leaving partial rows", async () => {
    const { db, run } = setup();
    await run("user", "create", "enes");
    await expect(run("user", "create", "ENES")).rejects.toThrow(/already exists/);
    await expect(run("user", "create", "x")).rejects.toThrow(CliError);
    const short = setup("short");
    await expect(short.run("user", "create", "bob")).rejects.toThrow(/at least 12/);
    expect(short.db.db.select().from(users).all()).toHaveLength(0);
    expect(db.db.select().from(users).all()).toHaveLength(1);
  });

  it("does not accept a password as an argument", async () => {
    const { run } = setup();
    await expect(run("user", "create", "enes", "hunter2hunter2")).rejects.toThrow(/Usage/);
  });

  it("reset-password changes the hash and revokes all sessions; disable/enable; list", async () => {
    const t = await createAuthApp();
    const { db, clock, addUser, login, get } = t;
    await addUser("alice");
    const s = await login("alice");
    const lines: string[] = [];
    const run = (password: string, ...argv: string[]) => runCli(argv, { db: db.db, clock, readPassword: async () => password, out: (l) => lines.push(l) });

    await run("brand new password", "user", "reset-password", "alice");
    expect((await get("/api/me", s.token)).statusCode).toBe(401);
    expect((await login("alice")).res.statusCode).toBe(401);
    const again = await login("alice", "brand new password");
    expect(again.res.statusCode).toBe(200);

    await run("", "user", "disable", "alice");
    expect((await get("/api/me", again.token)).statusCode).toBe(401);
    expect((await login("alice", "brand new password")).res.statusCode).toBe(403);
    expect(db.db.select().from(sessions).all().every((r) => r.revokedAt !== null)).toBe(true);

    await run("", "user", "list");
    expect(lines.at(-1)).toMatch(/^alice\t.*disabled\tsessions 0$/);
    await run("", "user", "enable", "alice");
    expect((await login("alice", "brand new password")).res.statusCode).toBe(200);
    await expect(run("", "user", "reset-password", "nobody")).rejects.toThrow(/No such user/);
  });

  it("reads the password from non-TTY stdin", async () => {
    expect(await readPasswordFromStream(Readable.from(["a very long secret\n"]))).toBe("a very long secret");
    expect(await readPasswordFromStream(Readable.from(["a very long secret\r\na very long secret\r\n"]))).toBe("a very long secret");
    await expect(readPasswordFromStream(Readable.from(["one\ntwo\n"]))).rejects.toThrow(/do not match/);
    await expect(readPasswordFromStream(Readable.from([""]))).rejects.toThrow(/No password/);
  });
});
