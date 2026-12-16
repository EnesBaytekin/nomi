#!/usr/bin/env node
// Generates local development secrets into ./.secrets (gitignored). Never overwrites existing files.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SECRETS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".secrets");

/** 32 random bytes as 64 hex chars: valid as the database key and as JWT/refresh secrets. */
const FILES = ["db_key", "jwt_secret", "refresh_key"];

export function ensureDevSecrets(dir = SECRETS_DIR) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const created = [];
  for (const name of FILES) {
    const file = path.join(dir, name);
    if (existsSync(file)) continue;
    // flag "wx" fails instead of overwriting if the file appears concurrently.
    writeFileSync(file, randomBytes(32).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    chmodSync(file, 0o600);
    created.push(name);
  }
  return { dir, created };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { dir, created } = ensureDevSecrets();
  console.log(created.length ? `Created in ${dir}: ${created.join(", ")}` : `Secrets already exist in ${dir}; nothing changed.`);
  console.log("Warning: losing .secrets/db_key makes data/nomi.db unreadable.");
}
