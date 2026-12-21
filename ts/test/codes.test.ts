// ts/hub.ts CODES is typed by hand; the hub's errors.rs is the source. They
// must name the same codes, under the same law (rule 6 in AGENTS.md).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CODES } from "../hub.ts";
import { parseCodes } from "../../web/src/data/codes.ts";

const source = fs.readFileSync(new URL("../../contracts/hub/src/errors.rs", import.meta.url), "utf8");

test("CODES names every code in errors.rs, under its law", () => {
  const rust = parseCodes(source);
  assert.ok(rust.length >= 30, `parsed only ${rust.length} codes`);
  const expected = Object.fromEntries(rust.map((c) => [c.code, [c.law, c.name]]));
  assert.deepEqual(CODES, expected);
});

test("every code has a meaning the site can show", () => {
  for (const c of parseCodes(source)) assert.ok(c.meaning.length > 10, `${c.code} ${c.name} has no doc comment`);
});
