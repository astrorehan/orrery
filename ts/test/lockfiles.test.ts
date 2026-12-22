// Both lockfiles install from the public npm registry. A machine whose npm
// uses a local mirror writes the mirror's URLs into the lockfile, and CI and
// anyone cloning the repository then fetch from a server they may not reach
// (it happened twice; each directory's .npmrc now names the registry).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config.ts";

const REGISTRY = "https://registry.npmjs.org/";

function fromRegistry(dir: string): void {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, dir, "package-lock.json"), "utf8")) as { packages: Record<string, { resolved?: string; link?: boolean }> };
  const elsewhere = Object.entries(lock.packages)
    .filter(([name, p]) => name !== "" && !p.link && p.resolved !== undefined && !p.resolved.startsWith(REGISTRY))
    .map(([name, p]) => `${name} ${p.resolved}`);
  assert.deepEqual(elsewhere, []);
  assert.match(fs.readFileSync(path.join(ROOT, dir, ".npmrc"), "utf8"), /^registry=https:\/\/registry\.npmjs\.org\/$/m);
}

// Top-level calls: the site counts tests by the lines that start with test(.
test("the root lockfile installs every package from the public registry", () => fromRegistry("."));
test("the site's lockfile installs every package from the public registry", () => fromRegistry("web"));
