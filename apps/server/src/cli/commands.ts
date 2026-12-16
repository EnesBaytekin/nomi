import { randomUUID } from "node:crypto";
import { MIN_PASSWORD_LENGTH } from "@nomi/shared";
import { hashPassword } from "../auth/password.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/connection.js";
import { revokeAllForUser } from "../repositories/sessions.js";
import {
  UsernameTakenError,
  createUserWithSeed,
  findUserByUsername,
  listUsers,
  setDisabledAt,
  setPasswordHash,
} from "../repositories/users.js";

export const USAGE = `Usage:
  user create <username>           create a user (with default categories/types); password prompted
  user reset-password <username>   set a new password and sign the user out everywhere
  user list                        list users
  user disable <username>          block login and revoke all sessions
  user enable <username>

The password is read without echo from the terminal (asked twice), or from stdin when not a TTY
(first line). It is never accepted as an argument.`;

export interface CliDeps {
  db: Db;
  clock: Clock;
  readPassword: () => Promise<string>;
  out: (line: string) => void;
}

/** Thrown for user-facing problems; the entry point prints the message and exits 1. */
export class CliError extends Error {}

const USERNAME_RE = /^[A-Za-z0-9._-]{3,64}$/;

function requireUser(db: Db, username: string | undefined) {
  if (!username) throw new CliError(USAGE);
  const user = findUserByUsername(db, username);
  if (!user) throw new CliError(`No such user: ${username}`);
  return user;
}

async function newPasswordHash(deps: CliDeps): Promise<string> {
  const password = await deps.readPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new CliError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  return hashPassword(password);
}

export async function runCli(argv: readonly string[], deps: CliDeps): Promise<void> {
  const [group, command, username, ...extra] = argv;
  if (group !== "user" || !command || extra.length > 0) throw new CliError(USAGE);
  const { db, clock, out } = deps;

  switch (command) {
    case "create": {
      if (!username) throw new CliError(USAGE);
      if (!USERNAME_RE.test(username)) {
        throw new CliError("Username must be 3-64 characters: letters, digits, '.', '_' or '-'.");
      }
      if (findUserByUsername(db, username)) throw new CliError(`User already exists: ${username}`);
      const passwordHash = await newPasswordHash(deps);
      try {
        createUserWithSeed(db, { id: randomUUID(), username, passwordHash, now: clock.now() });
      } catch (err) {
        if (err instanceof UsernameTakenError) throw new CliError(`User already exists: ${username}`);
        throw err;
      }
      out(`Created user ${username} with default categories and types.`);
      return;
    }
    case "reset-password": {
      const user = requireUser(db, username);
      const passwordHash = await newPasswordHash(deps);
      const revoked = db.transaction((tx) => {
        setPasswordHash(tx, user.id, passwordHash);
        return revokeAllForUser(tx, user.id, clock.now());
      });
      out(`Password updated for ${user.username}; ${revoked} session(s) revoked.`);
      return;
    }
    case "disable": {
      const user = requireUser(db, username);
      const revoked = db.transaction((tx) => {
        setDisabledAt(tx, user.id, clock.now());
        return revokeAllForUser(tx, user.id, clock.now());
      });
      out(`Disabled ${user.username}; ${revoked} session(s) revoked.`);
      return;
    }
    case "enable": {
      const user = requireUser(db, username);
      setDisabledAt(db, user.id, null);
      out(`Enabled ${user.username}.`);
      return;
    }
    case "list": {
      if (username) throw new CliError(USAGE);
      const rows = listUsers(db, clock.now());
      if (rows.length === 0) out("No users.");
      for (const u of rows) {
        const created = new Date(u.createdAt).toISOString();
        out(`${u.username}\t${u.id}\tcreated ${created}\t${u.disabledAt === null ? "active" : "disabled"}\tsessions ${u.activeSessions}`);
      }
      return;
    }
    default:
      throw new CliError(USAGE);
  }
}
