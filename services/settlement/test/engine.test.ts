import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "tillshare-engine-"));
const { db } = await import("../src/store/db.js");
const { FiberRpcError } = await import("../src/fiber/rpc.js");
const { BrandAuthority } = await import("../src/brand/authority.js");
const { SettlementEngine } = await import("../src/orchestrator/engine.js");
const { getSale, transition } = await import("../src/domain/sale.js");
const { brandById } = await import("../src/domain/catalog.js");
const { reconcileSale, ledgerChecks } = await import("../src/orchestrator/ledger.js");

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const sha = (h: string) => `0x${createHash("sha256").update(Buffer.from(h.slice(2), "hex")).digest("hex")}`;
const transport = (m: string) => new FiberRpcError("fake", m, -1, "unreachable (socket hang up)");

// A scripted stand-in for one Fiber node: just enough of the RPC surface the engine and authority use.
class FakeNode {
  invoices = new Map<string, { status: string; amount: bigint; createdAt?: number; expirySec?: number }>();
  payments = new Map<string, { status: string; preimage?: string; fee: bigint }>();
  inboundTlcs = new Map<string, number>();
  tlcStatus = new Map<string, string>();
  sendError: Error | null = null;
  getPaymentError: Error | null = null;
  settleError: Error | null = null;
  invoiceError: Error | null = null;
  constructor(readonly role: string, readonly pubkey: string) {}
  async nodeInfo() {
    return { pubkey: this.pubkey, version: "fake", commit_hash: "fake", addresses: [] };
  }
  async listChannels() {
    return [
      {
        channel_id: "0x01",
        pubkey: "hub",
        state: { state_name: "ChannelReady" },
        enabled: true,
        local_balance: "0x100000000000",
        remote_balance: "0x100000000000",
        offered_tlc_balance: "0x0",
        received_tlc_balance: "0x0",
        pending_tlcs: [...this.inboundTlcs].map(([hash, expiry]) => ({ id: "0x0", amount: "0x1", payment_hash: hash, expiry: `0x${expiry.toString(16)}`, status: { Inbound: this.tlcStatus.get(hash) ?? "Committed" } })),
      },
    ];
  }
  async newInvoice(p: { amount: bigint; paymentHash?: string; expirySeconds?: number }) {
    if (this.invoiceError) throw this.invoiceError;
    const hash = p.paymentHash ?? `0x${createHash("sha256").update(String(Math.random())).digest("hex")}`;
    this.invoices.set(hash, { status: "Open", amount: p.amount, createdAt: Date.now(), expirySec: p.expirySeconds });
    return { invoice_address: `fake-${hash}`, invoice: { currency: "Fibd", amount: `0x${p.amount.toString(16)}`, data: { timestamp: "0x0", payment_hash: hash, attrs: [] } } };
  }
  async getInvoice(hash: string) {
    const i = this.invoices.get(hash);
    if (!i) throw new FiberRpcError(this.role, "get_invoice", -32000, "invoice not found");
    const ts = i.createdAt ?? Date.now();
    const attrs = [{ expiry_time: `0x${(i.expirySec ?? 86_400).toString(16)}` }];
    return { invoice_address: "", invoice: { amount: `0x${i.amount.toString(16)}`, data: { payment_hash: hash, timestamp: `0x${ts.toString(16)}`, attrs } }, status: i.status };
  }
  async cancelInvoice(hash: string) {
    const i = this.invoices.get(hash);
    if (i && i.status !== "Paid") i.status = "Cancelled";
    return null;
  }
  async settleInvoice(hash: string) {
    if (this.settleError) throw this.settleError;
    this.invoices.get(hash)!.status = "Paid";
    this.inboundTlcs.delete(hash);
    return null;
  }
  async sendPayment(p: { invoice?: string }) {
    if (this.sendError) throw this.sendError;
    const hash = p.invoice!.slice(5);
    this.payments.set(hash, { status: "Inflight", fee: 9000n });
    return { payment_hash: hash, status: "Inflight", fee: "0x0" };
  }
  async getPayment(hash: string) {
    if (this.getPaymentError) throw this.getPaymentError;
    const p = this.payments.get(hash);
    if (!p) throw new FiberRpcError(this.role, "get_payment", -32000, `InvalidParameter: Payment session not found: ${hash}`);
    return { payment_hash: hash, status: p.status, payment_preimage: p.preimage ?? null, fee: `0x${p.fee.toString(16)}`, created_at: "0x0", last_updated_at: "0x0" };
  }
}

async function setup(stock = 100) {
  const retailer = new FakeNode("retailer", "03" + "aa".repeat(32));
  const hub = new FakeNode("hub", "03" + "bb".repeat(32));
  const brandNode = new FakeNode("brand-a", "03" + "cc".repeat(32));
  db.prepare("UPDATE products SET stock = ? WHERE sku = 'HAL-CUP-01'").run(stock);
  db.prepare("DELETE FROM brand_authorizations").run();
  const brand = new BrandAuthority(brandById("brand-a")!, brandNode as Any, () => hub.pubkey);
  await brand.init();
  const engine = new SettlementEngine(retailer as Any, hub as Any, new Map([["brand-a", brand]]));
  await engine.init();
  return { retailer, hub, brandNode, brand, engine };
}

async function heldSale(env: Awaited<ReturnType<typeof setup>>) {
  const sale = await env.engine.createCheckout("HAL-CUP-01", 1);
  env.retailer.invoices.get(sale.payment_hash)!.status = "Received";
  env.retailer.inboundTlcs.set(sale.payment_hash, Date.now() + 20 * 3_600_000);
  await env.engine.advance(sale.id);
  return getSale(sale.id)!;
}

test("an ambiguous send_payment error is reconciled from the node, not treated as a failure", async () => {
  const env = await setup();
  env.retailer.sendError = transport("send_payment");
  const s = await heldSale(env);
  assert.equal(s.state, "paying_brand");
  // The payment actually reached the node despite the error.
  env.retailer.sendError = null;
  const preimage = "0x" + "11".repeat(32);
  env.retailer.payments.set(s.payment_hash, { status: "Success", preimage, fee: 9000n });
  // Preimage must open the hash: make the fake's hash consistent.
  db.prepare("UPDATE sales SET payment_hash = ? WHERE id = ?").run(sha(preimage), s.id);
  env.retailer.payments.set(sha(preimage), { status: "Success", preimage, fee: 9000n });
  env.retailer.invoices.set(sha(preimage), { status: "Received", amount: 1n });
  env.retailer.inboundTlcs.set(sha(preimage), Date.now() + 3_600_000);
  await env.engine.advance(s.id);
  assert.equal(getSale(s.id)!.state, "settled");
});

test("an unreachable node leaves the sale unresolved instead of refunding", async () => {
  const env = await setup();
  const s = await heldSale(env);
  env.retailer.getPaymentError = transport("get_payment");
  await env.engine.advance(s.id);
  assert.equal(getSale(s.id)!.state, "paying_brand");
});

test("a refund is declared only after the held payment has left the store's channel", async () => {
  const env = await setup();
  env.retailer.sendError = new FiberRpcError("retailer", "send_payment", -32000, "Failed to build route");
  const s = await heldSale(env);
  assert.equal(s.state, "paying_brand");
  // No payment session exists; once the grace period passes the store may release.
  db.prepare("UPDATE events SET at = at - 10000 WHERE sale_id = ? AND type = 'paying_brand'").run(s.id);
  await env.engine.advance(s.id);
  assert.equal(getSale(s.id)!.state, "refunding", "TLC still pending, so not refunded yet");
  env.retailer.tlcStatus.set(s.payment_hash, "LocalRemoved");
  await env.engine.advance(s.id);
  assert.equal(getSale(s.id)!.state, "refunding", "removal not yet acknowledged");
  // fnn v0.10.1 keeps an acknowledged removal listed until the channel's next commitment.
  env.retailer.tlcStatus.set(s.payment_hash, "RemoveAckConfirmed");
  await env.engine.advance(s.id);
  assert.equal(getSale(s.id)!.state, "refunded");
});

test("the store pays the brand only within its own hold on the customer's payment", async () => {
  const env = await setup();
  const s = await heldSale(env);
  assert.equal(s.state, "paying_brand");
  const ev = db.prepare("SELECT data FROM events WHERE sale_id = ? AND type = 'paying_brand'").get(s.id) as { data: string };
  const limit = JSON.parse(ev.data).tlc_expiry_limit_ms as number;
  const inv = env.retailer.invoices.get(s.payment_hash)!;
  assert.ok(inv.expirySec! * 1000 >= 20 * 3_600_000, "store invoice outlives the customer's TLC");
  assert.ok(limit <= 20 * 3_600_000 - 4 * 3_600_000, "brand payment ends well before the hold does");

  // A store invoice that expires with the 15-minute checkout window must never lead to paying the brand.
  const short = await env.engine.createCheckout("HAL-CUP-01", 1);
  const rec = env.retailer.invoices.get(short.payment_hash)!;
  rec.expirySec = 15 * 60;
  rec.status = "Received";
  env.retailer.inboundTlcs.set(short.payment_hash, Date.now() + 20 * 3_600_000);
  await env.engine.advance(short.id);
  await env.engine.advance(short.id);
  const after = getSale(short.id)!;
  assert.notEqual(after.state, "paying_brand");
  assert.equal(env.retailer.payments.has(short.payment_hash), false, "no payment to the brand was sent");
});

test("a refund request becomes settlement if the brand leg turns out to have succeeded", async () => {
  const env = await setup();
  const s = await heldSale(env);
  const moved = transition(getSale(s.id)!, "refunding", { failure: "test" })!;
  const preimage = "0x" + "22".repeat(32);
  db.prepare("UPDATE sales SET payment_hash = ? WHERE id = ?").run(sha(preimage), moved.id);
  env.retailer.payments.set(sha(preimage), { status: "Success", preimage, fee: 1n });
  env.retailer.invoices.set(sha(preimage), { status: "Received", amount: 1n });
  await env.engine.advance(moved.id);
  assert.equal(getSale(moved.id)!.state, "settled");
});

test("brand paid but customer payment expired is recorded as a missed collection, not a refund", async () => {
  const env = await setup();
  const s = await heldSale(env);
  const preimage = "0x" + "33".repeat(32);
  db.prepare("UPDATE sales SET payment_hash = ? WHERE id = ?").run(sha(preimage), s.id);
  env.retailer.payments.set(sha(preimage), { status: "Success", preimage, fee: 1n });
  env.retailer.invoices.set(sha(preimage), { status: "Expired", amount: 1n });
  env.retailer.settleError = new FiberRpcError("retailer", "settle_invoice", -32000, "invoice is expired");
  await env.engine.advance(s.id);
  const after = getSale(s.id)!;
  assert.equal(after.state, "missed");
  assert.match(after.failure ?? "", /store bears this loss/);
});

test("stock reservations are atomic: two concurrent checkouts for the last item, one wins", async () => {
  const env = await setup(1);
  const results = await Promise.allSettled([env.engine.createCheckout("HAL-CUP-01", 1), env.engine.createCheckout("HAL-CUP-01", 1)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason), /Not enough consigned stock/);
});

test("a failed store invoice withdraws the brand authorization and releases the stock", async () => {
  const env = await setup(1);
  env.retailer.invoiceError = new Error("store node rejected the invoice");
  await assert.rejects(env.engine.createCheckout("HAL-CUP-01", 1));
  env.retailer.invoiceError = null;
  assert.equal(env.brand.available("HAL-CUP-01"), 1);
  const s = await env.engine.createCheckout("HAL-CUP-01", 1);
  assert.ok(s.id);
});

test("ledger reads the price from the store node's invoice, so a disagreement with Tillshare's record shows", async () => {
  const env = await setup();
  const wallet = new FakeNode("wallet", "03" + "dd".repeat(32));
  const deps = { wallet: wallet as Any, retailer: env.retailer as Any, brands: new Map([["brand-a", env.brand]]) };
  const settle = (s: Awaited<ReturnType<typeof env.engine.createCheckout>>, storeAmount: bigint) => {
    env.retailer.payments.set(s.payment_hash, { status: "Success", fee: 9000n });
    env.retailer.invoices.set(s.payment_hash, { status: "Paid", amount: storeAmount });
    env.brandNode.invoices.get(s.payment_hash)!.status = "Paid";
  };
  const before = ledgerChecks();
  const ok = await env.engine.createCheckout("HAL-CUP-01", 1);
  settle(ok, BigInt(ok.retail_amount));
  await reconcileSale(ok, deps);
  const bad = await env.engine.createCheckout("HAL-CUP-01", 1);
  settle(bad, BigInt(bad.retail_amount) - 1n);
  await reconcileSale(bad, deps);
  const after = ledgerChecks();
  assert.equal(after.rows - before.rows, 2);
  assert.equal(after.store_invoice_paid - before.store_invoice_paid, 2);
  assert.equal(after.price_matches_store_node - before.price_matches_store_node, 1, "the mismatched price is not counted as a match");
  assert.equal(after.share_matches_brand_node - before.share_matches_brand_node, 2);
});
