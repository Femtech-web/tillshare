import { createHash, randomBytes, randomUUID } from "node:crypto";
import { config, retailerFinalExpiryMs } from "../config.js";
import { big, FiberNode, FiberRpcError, type Hex, type Payment } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { productBySku } from "../domain/catalog.js";
import { getSale, insertSale, openSales, type Sale, transition } from "../domain/sale.js";
import { expiresAt } from "../domain/verify.js";
import { db, kvGet, kvSet, logEvent, now } from "../store/db.js";

const sha256 = (h: Hex) => `0x${createHash("sha256").update(Buffer.from(h.slice(2), "hex")).digest("hex")}`;

export class CheckoutError extends Error {}

type LegState = { kind: "absent" } | { kind: "known"; payment: Payment } | { kind: "unknown"; reason: string };

// The store's settlement engine. It holds the customer's payment, pays the brand with the same
// payment hash, and settles only with the preimage the brand released.
export class SettlementEngine {
  private busy = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private lastSweep = 0;
  retailerPubkey = "";
  hubPubkey = "";
  onSettled: ((s: Sale) => Promise<void>) | null = null;

  constructor(
    readonly retailer: FiberNode,
    readonly hub: FiberNode,
    readonly brands: Map<string, BrandAuthority>,
  ) {}

  async init() {
    this.retailerPubkey = (await this.retailer.nodeInfo()).pubkey;
    this.hubPubkey = (await this.hub.nodeInfo()).pubkey;
  }

  async createCheckout(sku: string, qty: number, channel = "checkout"): Promise<Sale> {
    const product = productBySku(sku);
    if (!product) throw new CheckoutError("Unknown product");
    const brand = this.brands.get(product.brandId);
    if (!brand) throw new CheckoutError("Unknown brand");
    const auth = await brand.authorize({ sku, qty, retailerPubkey: this.retailerPubkey });
    try {
      const inv = await this.retailer.newInvoice({
        amount: big(auth.terms.retail),
        paymentHash: auth.paymentHash,
        description: JSON.stringify({ order: auth.terms.order, sku, qty }),
        expirySeconds: config.storeInvoiceExpirySeconds,
        finalExpiryDeltaMs: retailerFinalExpiryMs,
      });
      return insertSale({
        id: randomUUID(),
        order_id: auth.terms.order,
        sku,
        brand_id: product.brandId,
        qty,
        retail_amount: big(auth.terms.retail).toString(),
        brand_amount: auth.amount.toString(),
        payment_hash: auth.paymentHash,
        brand_invoice: auth.invoiceAddress,
        retailer_invoice: inv.invoice_address,
        channel,
        access_token: randomBytes(18).toString("base64url"),
      });
    } catch (e) {
      // Never leave a brand authorization (and its reserved stock) behind without a sale.
      await this.retailer.cancelInvoice(auth.paymentHash).catch(() => undefined);
      await brand.withdraw(auth.paymentHash).catch(() => undefined);
      logEvent(null, "checkout.orphan_withdrawn", { hash: auth.paymentHash, message: (e as Error).message });
      throw e;
    }
  }

  start(intervalMs = 300) {
    const loop = async () => {
      await this.tick().catch((e) => logEvent(null, "engine.error", { message: (e as Error).message }));
      this.timer = setTimeout(loop, intervalMs);
    };
    void loop();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
  }

  async tick() {
    await Promise.all(openSales().map((s) => this.advance(s.id)));
    if (now() - this.lastSweep > 60_000) {
      this.lastSweep = now();
      for (const b of this.brands.values()) await b.sweep().catch(() => undefined);
    }
  }

  async advance(id: string) {
    if (this.busy.has(id)) return;
    this.busy.add(id);
    try {
      for (let i = 0; i < 6; i++) {
        const sale = getSale(id);
        if (!sale) return;
        const next = await this.step(sale);
        if (!next || next.state === sale.state) return;
        if (next.state === "settled") await this.onSettled?.(next).catch(() => undefined);
      }
    } catch (e) {
      logEvent(id, "step.error", { message: (e as Error).message });
    } finally {
      this.busy.delete(id);
    }
  }

  private async step(s: Sale): Promise<Sale | null> {
    switch (s.state) {
      case "awaiting_payment":
        return this.onAwaiting(s);
      case "held":
        return this.onHeld(s);
      case "paying_brand":
        return this.onPayingBrand(s);
      case "brand_paid":
        return this.onBrandPaid(s);
      case "refunding":
        return this.onRefunding(s);
      default:
        return null;
    }
  }

  private async incomingTlc(hash: string) {
    for (const c of await this.retailer.listChannels(this.hubPubkey)) {
      // A removal both sides have acknowledged stays listed until the next commitment, but the funds are already released.
      const t = c.pending_tlcs.find((x) => x.payment_hash === hash && "Inbound" in x.status && (x.status as { Inbound: string }).Inbound !== "RemoveAckConfirmed");
      if (t) return t;
    }
    return null;
  }

  // What the store's node knows about its payment to the brand. A transport error is not an answer.
  private async brandLeg(hash: Hex): Promise<LegState> {
    try {
      return { kind: "known", payment: await this.retailer.getPayment(hash) };
    } catch (e) {
      if (e instanceof FiberRpcError && e.code !== -1 && /not found|no payment|does not exist/i.test(e.message)) return { kind: "absent" };
      return { kind: "unknown", reason: (e as Error).message };
    }
  }

  private async onAwaiting(s: Sale) {
    const { status } = await this.retailer.getInvoice(s.payment_hash);
    if (status === "Received") {
      const t = await this.incomingTlc(s.payment_hash);
      if (!t) return null;
      const expiry = Number(big(t.expiry));
      return transition(s, "held", { incoming_expiry: expiry }, { hold_window_ms: expiry - now() });
    }
    if (status === "Paid") return null;
    if (status === "Expired" || status === "Cancelled" || now() > s.created_at + config.checkoutTtlSeconds * 1000 + 30_000) {
      await this.retailer.cancelInvoice(s.payment_hash).catch(() => undefined);
      await this.brands.get(s.brand_id)?.withdraw(s.payment_hash).catch(() => undefined);
      return transition(s, "expired");
    }
    return null;
  }

  private async onHeld(s: Sale) {
    const brand = this.brands.get(s.brand_id)!;
    const expiry = s.incoming_expiry ?? Number(big((await this.incomingTlc(s.payment_hash))?.expiry));
    // fnn releases a held payment at the earlier of its TLC expiry and the store invoice's expiry.
    const invoiceEnds = expiresAt((await this.retailer.getInvoice(s.payment_hash as Hex)).invoice);
    const limit = Math.min(expiry || 0, invoiceEnds) - now() - config.safetyMarginMs;
    const needed = config.brandFinalExpiryMs + config.hubExpiryDeltaMs;
    if (!expiry || limit < needed) {
      return transition(s, "refunding", { failure: "Customer payment expires too soon to pay the brand safely" });
    }
    const status = await brand.status(s.payment_hash);
    if (status !== "Open") {
      return transition(s, "refunding", { failure: `Brand authorization is ${status}` });
    }
    this.trackConcurrency();
    const paying = transition(s, "paying_brand", {}, { tlc_expiry_limit_ms: limit });
    if (!paying) return null;
    try {
      await this.retailer.sendPayment({ invoice: s.brand_invoice, tlcExpiryLimitMs: limit });
    } catch (e) {
      logEvent(s.id, "brand_leg.send_error", { message: (e as Error).message });
    }
    // Whatever send_payment answered, the node's payment record decides the next step (see onPayingBrand).
    return paying;
  }

  private async onPayingBrand(s: Sale) {
    const leg = await this.brandLeg(s.payment_hash);
    if (leg.kind === "unknown") return null; // stay put: the payment may still be in flight
    if (leg.kind === "absent") {
      const age = now() - (db.prepare("SELECT MAX(at) AS at FROM events WHERE sale_id = ? AND type = 'paying_brand'").get(s.id) as { at: number }).at;
      if (age < 3000) return null;
      // The node never created a payment session, so nothing can reach the brand: safe to release.
      return transition(s, "refunding", { failure: "Brand payment was never started by the store's node" });
    }
    const p = leg.payment;
    if (p.status === "Success" && p.payment_preimage) {
      if (sha256(p.payment_preimage) !== s.payment_hash) throw new Error("preimage does not open the payment hash");
      return transition(s, "brand_paid", { preimage: p.payment_preimage }, { brand_fee: big(p.fee).toString(), node_updated_at: Number(big(p.last_updated_at)) });
    }
    if (p.status === "Failed") {
      return transition(s, "refunding", { failure: `Brand payment failed: ${p.failed_error ?? "unknown"}` });
    }
    return null;
  }

  private async onBrandPaid(s: Sale) {
    try {
      await this.retailer.settleInvoice(s.payment_hash, s.preimage!);
    } catch (e) {
      if (!/already paid/i.test((e as Error).message)) {
        const { status } = await this.retailer.getInvoice(s.payment_hash);
        const tlc = await this.incomingTlc(s.payment_hash);
        if ((status === "Cancelled" || status === "Expired") && !tlc) {
          return transition(s, "missed", {
            failure: "The brand was paid, but the customer's payment expired before the store collected. The store bears this loss.",
          });
        }
        throw e;
      }
    }
    const { status } = await this.retailer.getInvoice(s.payment_hash);
    if (status !== "Paid") return null;
    return transition(s, "settled");
  }

  private async onRefunding(s: Sale) {
    const leg = await this.brandLeg(s.payment_hash);
    if (leg.kind === "unknown") return null;
    if (leg.kind === "known" && leg.payment.status === "Success" && leg.payment.payment_preimage) {
      return transition(s, "brand_paid", { preimage: leg.payment.payment_preimage }, { reason: "brand leg succeeded after a refund was requested" });
    }
    if (leg.kind === "known" && leg.payment.status !== "Failed") return null; // still in flight: wait for a final answer
    try {
      await this.retailer.cancelInvoice(s.payment_hash);
    } catch (e) {
      const msg = (e as Error).message;
      if (/preimage already exists/i.test(msg)) return null;
      if (!/cancel/i.test(msg)) throw e;
    }
    const { status } = await this.retailer.getInvoice(s.payment_hash);
    if (status !== "Cancelled") return null;
    // Only call it refunded once the customer's held payment has actually left the store's channel.
    if (await this.incomingTlc(s.payment_hash)) return null;
    await this.brands.get(s.brand_id)?.withdraw(s.payment_hash).catch(() => undefined);
    return transition(s, "refunded", {}, { verified: "store invoice cancelled and held TLC released" });
  }

  private trackConcurrency() {
    const n = (db.prepare("SELECT COUNT(*) AS n FROM sales WHERE state IN ('held', 'paying_brand')").get() as { n: number }).n;
    if (n > Number(kvGet("max_concurrent") ?? 0)) kvSet("max_concurrent", String(n));
  }
}
