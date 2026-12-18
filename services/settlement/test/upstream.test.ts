import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tillshare-upstream-"));
const { db } = await import("../src/store/db.js");
const { FiberRpcError } = await import("../src/fiber/rpc.js");
const { BrandAuthority, BrandError } = await import("../src/brand/authority.js");
const { listProducts } = await import("../src/domain/catalog.js");
const { payUpstream, reconcileUpstream, supplierFeeCap } = await import("../src/brand/upstream.js");

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const CKB = 100_000_000n;

// A brand node that records each send and answers get_payment from a script.
class SupplierNode {
  sends: { invoice?: string; maxFeeAmount?: bigint }[] = [];
  payments = new Map<string, { status: string; fee: bigint }>();
  outcome: "Success" | "Failed" | "Inflight" = "Success";
  loseSendAnswer = false;
  async nodeInfo() {
    return { pubkey: "brand", version: "fake", commit_hash: "fake", addresses: [] };
  }
  async listChannels() {
    return [{ channel_id: "0x01", state: { state_name: "ChannelReady" }, enabled: true, local_balance: "0x0", remote_balance: "0x0" }];
  }
  async sendPayment(p: { invoice?: string; maxFeeAmount?: bigint }) {
    this.sends.push(p);
    this.payments.set(p.invoice!, { status: this.outcome, fee: 4_000n });
    if (this.loseSendAnswer) throw new FiberRpcError("brand", "send_payment", -1, "unreachable (socket hang up)");
    return {};
  }
  async getPayment(hash: string) {
    const p = this.payments.get(hash);
    if (!p) throw new FiberRpcError("brand", "get_payment", -32000, "Payment session not found");
    return { status: p.status, fee: `0x${p.fee.toString(16)}` };
  }
}

let n = 0;
function pilotBrand(proceeds: bigint) {
  const id = `p-test-${++n}`;
  const node = new SupplierNode();
  const brand = new BrandAuthority({ id, node: "pilot", name: "Test", craft: "", location: "", story: "", kind: "pilot" } as Any, node as Any, () => "hub");
  db.prepare("INSERT INTO brand_authorizations (payment_hash, brand_id, sku, qty, order_id, retailer, amount, status, created_at) VALUES (?, ?, 'x', 1, ?, 'r', ?, 'Paid', ?)").run(
    `0xa${n}`, id, `o-${id}`, proceeds.toString(), Date.now(),
  );
  return { brand, node };
}
// The fake keys payments by invoice string, so each invoice doubles as its payment hash.
const pay = (brand: Any, hash: string, amount: bigint, restock?: { sku: string; units: number }) =>
  payUpstream(brand, { invoice: hash, hash: hash as Any, amount, note: "Clay", restock, waitMs: 300 });
const stock = (sku: string) => (db.prepare("SELECT stock FROM products WHERE sku = ?").get(sku) as { stock: number }).stock;

test("two supplier payments can't both spend the same proceeds", async () => {
  const { brand, node } = pilotBrand(10n * CKB);
  const results = await Promise.allSettled([pay(brand, "0xb1", 6n * CKB), pay(brand, "0xb2", 6n * CKB)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(results.some((r) => r.status === "rejected" && r.reason instanceof BrandError));
  assert.equal(node.sends.length, 1);
  assert.equal(brand.ledgerBalance(), 10n * CKB - 6n * CKB - 4_000n);
});

test("the routing fee cap is reserved and passed to the node", async () => {
  const { brand, node } = pilotBrand(10n * CKB);
  await assert.rejects(pay(brand, "0xc1", 10n * CKB), BrandError);
  assert.equal(node.sends.length, 0);
  const r = await pay(brand, "0xc2", 9n * CKB);
  assert.equal(r.status, "Success");
  assert.equal(node.sends[0]!.maxFeeAmount, supplierFeeCap(9n * CKB));
});

test("an unfinished payment holds its amount and fee cap until the node reports it", async () => {
  const { brand, node } = pilotBrand(10n * CKB);
  node.outcome = "Inflight";
  const r = await pay(brand, "0xd1", 4n * CKB);
  assert.equal(r.status, "Inflight");
  assert.equal(brand.ledgerBalance(), 10n * CKB - 4n * CKB - supplierFeeCap(4n * CKB));
  node.payments.get("0xd1")!.status = "Failed";
  await reconcileUpstream(brand);
  assert.equal(brand.ledgerBalance(), 10n * CKB);
});

test("paying the same invoice again never sends twice and restocks once", async () => {
  const { brand, node } = pilotBrand(10n * CKB);
  const sku = listProducts("brand-a")[0]!.sku;
  const start = stock(sku);
  const [a, b] = await Promise.all([pay(brand, "0xe1", 2n * CKB, { sku, units: 3 }), pay(brand, "0xe1", 2n * CKB, { sku, units: 3 })]);
  const again = await pay(brand, "0xe1", 2n * CKB, { sku, units: 3 });
  await reconcileUpstream(brand);
  assert.equal(node.sends.length, 1);
  assert.equal([a, b].filter((r) => !r.repeated).length, 1);
  assert.equal(again.repeated, true);
  assert.equal(again.status, "Success");
  assert.equal(stock(sku), start + 3);
});

test("a lost send answer is settled from the node's record, and the restock follows once", async () => {
  const { brand, node } = pilotBrand(10n * CKB);
  const sku = listProducts("brand-a")[0]!.sku;
  const start = stock(sku);
  node.loseSendAnswer = true;
  node.outcome = "Inflight";
  const r = await pay(brand, "0xf1", 2n * CKB, { sku, units: 2 });
  assert.equal(r.status, "Inflight");
  assert.equal(r.restocked, null);
  assert.equal(stock(sku), start);
  node.payments.get("0xf1")!.status = "Success";
  await reconcileUpstream(brand);
  await reconcileUpstream(brand);
  assert.equal(stock(sku), start + 2);
  assert.equal(brand.ledgerBalance(), 10n * CKB - 2n * CKB - 4_000n);
});

test("a send that never reached the node is marked failed and releases the reservation", async () => {
  const { brand, node } = pilotBrand(10n * CKB);
  node.sendPayment = async () => {
    throw new FiberRpcError("brand", "send_payment", -32000, "Failed to build route");
  };
  const r = await pay(brand, "0xf2", 3n * CKB);
  assert.equal(r.status, "Failed");
  assert.equal(brand.ledgerBalance(), 10n * CKB);
});
