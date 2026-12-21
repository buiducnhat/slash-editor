#!/usr/bin/env node
/**
 * Runs before `next build` (see `package.json`'s `build` script). Builds
 * `/r/:name.json` — the shadcn registry, from `registry.json` + `registry/**`
 * — directly into `public/r/`.
 *
 * Path is a hard constraint: published `components.json` files already
 * point at `/r/{name}.json`.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const siteDir = fileURLToPath(new URL("..", import.meta.url));

function buildRegistry() {
  console.log("[prebuild] shadcn build (registry)");
  execFileSync("pnpm", ["exec", "shadcn", "build"], { cwd: siteDir, stdio: "inherit" });

  const src = path.join(siteDir, "public", "r");
  if (!existsSync(src)) {
    throw new Error(`registry build did not produce ${src}`);
  }
  console.log(`[prebuild] registry -> public/r`);
}

buildRegistry();
