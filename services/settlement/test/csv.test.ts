import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tillshare-csv-"));
const { csv } = await import("../src/api/server.js");

test("statement cells that look like formulas are written as text; numbers stay numbers", () => {
  const out = csv([{ note: "=HYPERLINK(\"http://x\")", brand: "+cmd", who: "@sum", amount: "-4.00", fee: "0.004" }]).split("\n")[1];
  assert.equal(out, `"'=HYPERLINK(""http://x"")",'+cmd,'@sum,-4.00,0.004`);
});
