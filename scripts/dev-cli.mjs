#!/usr/bin/env node
// Admin CLI against the local development database: npm run cli -- user create <username>
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { devEnv } from "./dev-env.mjs";
import { ensureDevSecrets } from "./dev-secrets.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { dir } = ensureDevSecrets();
const build = spawnSync("npm", ["run", "build", "-w", "@nomi/shared"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
if (build.status !== 0) process.exit(build.status ?? 1);
const tsx = path.join(root, "node_modules", ".bin", "tsx");
const run = spawnSync(tsx, [path.join(root, "apps/server/src/cli.ts"), ...process.argv.slice(2)], { cwd: root, env: devEnv(root, dir), stdio: "inherit" });
process.exit(run.status ?? 1);
