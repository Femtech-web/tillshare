import { createHash, randomUUID } from "node:crypto";
import { config, retailerFinalExpiryMs } from "../config.js";
import { big, FiberNode, FiberRpcError, type Hex } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { productBySku } from "../domain/catalog.js";
import { getSale, insertSale, openSales, type Sale, transition } from "../domain/sale.js";
import { db, kvGet, kvSet, logEvent, now } from "../store/db.js";

const sha256 = (h: Hex) => `0x${createHash("sha256").update(Buffer.from(h.slice(2), "hex")).digest("hex")}`;

export class CheckoutError extends Error {}

// The store's settlement engine. It holds the customer's payment, pays the brand with the same
// payment hash, and settles only with the preimage the brand released.
export class SettlementEngine {
  private busy = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  retailerPubkey = "";
  hubPubkey = "";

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
    const inv = await this.retailer.newInvoice({
      amount: big(auth.terms.retail),
      paymentHash: auth.paymentHash,
      description: JSON.stringify({ order: auth.terms.order, sku, qty }),
      expirySeconds: config.checkoutTtlSeconds,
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
    });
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

  private async incomingExpiry(hash: string): Promise<number | null> {
    for (const c of await this.retailer.listChannels(this.hubPubkey)) {
      const t = c.pending_tlcs.find((x) => x.payment_hash === hash && "Inbound" in x.status);
      if (t) return Number(big(t.expiry));
    }
    return null;
  }

  private async onAwaiting(s: Sale) {
    const { status } = await this.retailer.getInvoice(s.payment_hash);
    if (status === "Received") {
      const expiry = await this.incomingExpiry(s.payment_hash);
      if (!expiry) return null;
      return transition(s, "held", { incoming_expiry: expiry }, { hold_window_ms: expiry - now() });
    }
    if (status === "Paid") return null; // cannot happen without a preimage; leave for an operator
    if (status === "Expired" || status === "Cancelled" || now() > s.created_at + config.checkoutTtlSeconds * 1000 + 30_000) {
      await this.release(s, false);
      return transition(s, "expired");
    }
    return null;
  }

  private async onHeld(s: Sale) {
    const brand = this.brands.get(s.brand_id)!;
    const expiry = s.incoming_expiry ?? (await this.incomingExpiry(s.payment_hash));
    const limit = (expiry ?? 0) - now() - config.safetyMarginMs;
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
      const msg = (e as Error).message;
      if (/already exists/i.test(msg)) return paying;
      return transition(paying, "refunding", { failure: `Brand payment could not start: ${msg.replace(/^[^:]+: /, "")}` });
    }
    return paying;
  }

  private async onPayingBrand(s: Sale) {
    let p;
    try {
      p = await this.retailer.getPayment(s.payment_hash);
    } catch (e) {
      if (e instanceof FiberRpcError && /not found|no payment/i.test(e.message)) {
        // Crashed between persisting the intent and sending: the payment never started, so start it.
        const limit = (s.incoming_expiry ?? 0) - now() - config.safetyMarginMs;
        await this.retailer.sendPayment({ invoice: s.brand_invoice, tlcExpiryLimitMs: limit });
        return null;
      }
      throw e;
    }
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
      if (!/already paid/i.test((e as Error).message)) throw e;
    }
    const { status } = await this.retailer.getInvoice(s.payment_hash);
    if (status !== "Paid") return null;
    return transition(s, "settled");
  }

  private async onRefunding(s: Sale) {
    try {
      await this.retailer.cancelInvoice(s.payment_hash);
    } catch (e) {
      const msg = (e as Error).message;
      if (/preimage already exists/i.test(msg)) {
        // The brand leg succeeded after all: the only safe exit is settlement.
        const p = await this.retailer.getPayment(s.payment_hash);
        if (p.status === "Success" && p.payment_preimage) return transition(s, "brand_paid", { preimage: p.payment_preimage });
        return null;
      }
      if (!/cancel/i.test(msg)) throw e;
    }
    const { status } = await this.retailer.getInvoice(s.payment_hash);
    if (status !== "Cancelled") return null;
    await this.release(s, true);
    return transition(s, "refunded");
  }

  // Tell the brand to void its authorization so the stock is released.
  private async release(s: Sale, afterHold: boolean) {
    if (afterHold) {
      try {
        const p = await this.retailer.getPayment(s.payment_hash);
        if (p.status !== "Failed") return;
      } catch {
        // no brand payment was ever started
      }
    }
    try {
      await this.retailer.cancelInvoice(s.payment_hash);
    } catch {
      // already cancelled or expired
    }
    await this.brands.get(s.brand_id)?.withdraw(s.payment_hash).catch(() => undefined);
  }

  private trackConcurrency() {
    const n = (db.prepare("SELECT COUNT(*) AS n FROM sales WHERE state IN ('held', 'paying_brand')").get() as { n: number }).n;
    if (n > Number(kvGet("max_concurrent") ?? 0)) kvSet("max_concurrent", String(n));
  }
}
