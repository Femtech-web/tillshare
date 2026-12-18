import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tillshare-test-"));
const { insertSale, getSale, transition, IllegalTransition } = await import("../src/domain/sale.js");

let n = 0;
const fresh = () =>
  insertSale({
    id: `sale-${++n}`,
    order_id: `TS-T${n.toString().padStart(6, "0")}`,
    sku: "HAL-CUP-01",
    brand_id: "brand-a",
    qty: 1,
    retail_amount: "1200000000",
    brand_amount: "900000000",
    payment_hash: `0x${n.toString(16).padStart(64, "0")}`,
    brand_invoice: "fibt-brand",
    retailer_invoice: "fibt-store",
    channel: "test",
    access_token: null,
  });

test("happy path follows the supplier-first order", () => {
  let s = fresh();
  s = transition(s, "held", { incoming_expiry: Date.now() + 86_400_000 })!;
  s = transition(s, "paying_brand")!;
  s = transition(s, "brand_paid", { preimage: `0x${"11".repeat(32)}` })!;
  s = transition(s, "settled")!;
  assert.equal(getSale(s.id)!.state, "settled");
});

test("a store cannot settle before the brand is paid", () => {
  const s = fresh();
  assert.throws(() => transition(s, "settled"), IllegalTransition);
  const held = transition(s, "held")!;
  assert.throws(() => transition(held, "settled"), IllegalTransition);
  const paying = transition(held, "paying_brand")!;
  assert.throws(() => transition(paying, "settled"), IllegalTransition);
});

test("once the brand is paid, a refund is impossible", () => {
  let s = fresh();
  s = transition(transition(transition(s, "held")!, "paying_brand")!, "brand_paid", { preimage: `0x${"22".repeat(32)}` })!;
  assert.throws(() => transition(s, "refunding"), IllegalTransition);
  assert.throws(() => transition(s, "refunded"), IllegalTransition);
});

test("a refund discovered to be impossible can only continue to settlement", () => {
  let s = fresh();
  s = transition(transition(transition(s, "held")!, "paying_brand")!, "refunding")!;
  s = transition(s, "brand_paid", { preimage: `0x${"33".repeat(32)}` })!;
  assert.equal(s.state, "brand_paid");
});

test("terminal states have no exits", () => {
  const s = transition(fresh(), "expired")!;
  for (const to of ["held", "paying_brand", "brand_paid", "settled", "refunding", "refunded"] as const) {
    assert.throws(() => transition(s, to), IllegalTransition);
  }
});

test("concurrent transitions from the same version: only one wins", () => {
  const s = fresh();
  const a = transition(s, "held");
  const b = transition(s, "expired");
  assert.ok(a);
  assert.equal(b, null);
  assert.equal(getSale(s.id)!.state, "held");
});

test("a recorded preimage can never be replaced", () => {
  let s = fresh();
  s = transition(transition(transition(s, "held")!, "paying_brand")!, "refunding")!;
  s = transition(s, "brand_paid", { preimage: `0x${"44".repeat(32)}` })!;
  assert.throws(() => transition({ ...s, state: "refunding" }, "brand_paid", { preimage: `0x${"55".repeat(32)}` }), IllegalTransition);
});
