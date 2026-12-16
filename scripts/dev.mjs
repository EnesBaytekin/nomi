#!/usr/bin/env node
// Starts shared (tsc watch), the API server and the web dev server together.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDevSecrets } from "./dev-secrets.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { dir: secrets, created } = ensureDevSecrets();
if (created.length) console.log(`[dev] generated secrets: ${created.join(", ")}`);

const build = spawnSync("npm", ["run", "build", "-w", "@nomi/shared"], { cwd: root, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const env = {
  ...process.env,
  NODE_ENV: "development",
  DATA_DIR: path.join(root, "data"),
  SECRETS_DIR: secrets,
  PUBLIC_ORIGIN: "http://localhost:5173",
};

const children = [
  spawn("npm", ["run", "dev", "-w", "@nomi/shared"], { cwd: root, env, stdio: "inherit" }),
  spawn("npm", ["run", "dev", "-w", "@nomi/server"], { cwd: root, env, stdio: "inherit" }),
  spawn("npm", ["run", "dev", "-w", "@nomi/web"], { cwd: root, env, stdio: "inherit" }),
];

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500).unref();
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
for (const c of children) c.on("exit", (code) => stop(code ?? 0));
