// ts/hub.ts CODES is typed by hand. The hub's and desk's errors.rs files
// must name the same codes, under the same law (rule 6 in AGENTS.md).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CODES } from "../hub.ts";
import { parseCodes } from "../../web/src/data/codes.ts";

const source = (crate: string) => fs.readFileSync(new URL(`../../contracts/${crate}/src/errors.rs`, import.meta.url), "utf8");
const rust = [...parseCodes(source("hub")), ...parseCodes(source("desk")).map((c) => ({ ...c, law: "Desk" }))];

test("CODES names every code in errors.rs, under its law", () => {
  assert.ok(rust.length >= 30, `parsed only ${rust.length} codes`);
  const expected = Object.fromEntries(rust.map((c) => [c.code, [c.law, c.name]]));
  assert.deepEqual(CODES, expected);
});

test("every code has a meaning the site can show", () => {
  for (const c of rust) assert.ok(c.meaning.length > 10, `${c.code} ${c.name} has no doc comment`);
});
