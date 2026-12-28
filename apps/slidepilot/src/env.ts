/**
 * Load repository-root env files (.env.local, .env) for the SlidePilot server.
 * Existing process.env values always win so `pnpm dev` and tests can override.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
// src/env.ts (dev) and dist/env.js (build) both live two levels below apps/slidepilot.
const appRoot = resolve(here, "..");
const repoRoot = resolve(appRoot, "..", "..");

function loadFile(path: string): void {
  if (!existsSync(path)) return;
  const parsed = parseEnv(readFileSync(path, "utf8"));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadFile(join(appRoot, ".env.local"));
loadFile(join(appRoot, ".env"));
loadFile(join(repoRoot, ".env.local"));
loadFile(join(repoRoot, ".env"));
