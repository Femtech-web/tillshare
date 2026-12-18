import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tillshare-search-"));
await import("../src/domain/catalog.js");
const { insertSale, transition, searchSales } = await import("../src/domain/sale.js");

const seed = (n: number, sku: string, brand: string) =>
  insertSale({
    id: `s-${n}`,
    order_id: `TS-${String(n).padStart(6, "0")}`,
    sku,
    brand_id: brand,
    qty: 1,
    retail_amount: "1200000000",
    brand_amount: "900000000",
    payment_hash: `0x${n.toString(16).padStart(64, "0")}`,
    brand_invoice: "fibt-brand",
    retailer_invoice: "fibt-store",
    channel: "test",
    access_token: null,
  });

for (let i = 1; i <= 25; i++) {
  const s = seed(i, i % 5 === 0 ? "MAR-TOT-01" : "HAL-CUP-01", i % 5 === 0 ? "brand-b" : "brand-a");
  if (i % 2 === 0) transition(s, "expired");
}

const base = { brandIds: ["brand-a", "brand-b"], page: 1, size: 10, order: "newest" as const };

test("pages carry an accurate total and do not overlap", () => {
  const p1 = searchSales(base);
  const p3 = searchSales({ ...base, page: 3 });
  assert.equal(p1.total, 25);
  assert.equal(p1.rows.length, 10);
  assert.equal(p3.rows.length, 5);
  const ids = new Set([...p1.rows, ...searchSales({ ...base, page: 2 }).rows, ...p3.rows].map((r) => r.id));
  assert.equal(ids.size, 25);
});

test("filters by state, brand visibility and search text, with matching totals", () => {
  assert.equal(searchSales({ ...base, states: ["expired"] }).total, 12);
  assert.equal(searchSales({ ...base, brandIds: ["brand-b"] }).total, 5);
  assert.equal(searchSales({ ...base, q: "tote" }).total, 5, "matches product title");
  assert.equal(searchSales({ ...base, q: "Marrow" }).total, 5, "matches brand name");
  assert.equal(searchSales({ ...base, q: "TS-000007" }).rows[0]?.id, "s-7", "matches order id");
  assert.equal(searchSales({ ...base, q: "100%" }).total, 0, "LIKE wildcards are escaped");
  assert.equal(searchSales({ ...base, brandIds: [] }).total, 0, "no visible brands, no rows");
});

test("orders newest first by default and oldest first on request", () => {
  const ts = (o: "newest" | "oldest") => searchSales({ ...base, order: o, size: 25 }).rows.map((r) => r.created_at);
  const newest = ts("newest");
  assert.deepEqual(newest, [...newest].sort((a, b) => b - a));
  const oldest = ts("oldest");
  assert.deepEqual(oldest, [...oldest].sort((a, b) => a - b));
});
