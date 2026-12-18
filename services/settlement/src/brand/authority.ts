import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { big, FiberNode, FiberRpcError, fundingTx, type Hex, type InvoiceStatus } from "../fiber/rpc.js";
import { type BrandProfile, PRODUCTS, productBySku } from "../domain/catalog.js";
import { encodeTerms, type SaleTerms } from "../domain/terms.js";
import { db, logEvent, now } from "../store/db.js";

export class BrandError extends Error {}

// The brand's own authority: it alone decides price, share, stock and which store may sell.
// In production each brand runs this next to its own node; here Tillshare operates both demo brands.
export class BrandAuthority {
  pubkey = "";
  offline = false;

  constructor(
    readonly profile: BrandProfile,
    readonly node: FiberNode,
    private readonly hubPubkey: () => string,
  ) {}

  async init() {
    this.pubkey = (await this.node.nodeInfo()).pubkey;
  }

  identity() {
    return { id: this.profile.id, name: this.profile.name, pubkey: this.pubkey };
  }

  available(sku: string) {
    const p = productBySku(sku);
    if (!p) return 0;
    const used = db
      .prepare("SELECT COALESCE(SUM(qty), 0) AS n FROM brand_authorizations WHERE sku = ? AND status IN ('Open', 'Received', 'Paid')")
      .get(sku) as { n: number };
    return p.stock - Number(used.n);
  }

  async authorize(req: { sku: string; qty: number; retailerPubkey: string }) {
    if (this.offline) throw new BrandError(`${this.profile.name} is offline`);
    const p = productBySku(req.sku);
    if (!p || p.brandId !== this.profile.id) throw new BrandError("Unknown product for this brand");
    if (this.available(req.sku) < req.qty) throw new BrandError("Not enough consigned stock");
    const terms: SaleTerms = {
      v: 1,
      order: `TS-${randomBytes(5).toString("hex").toUpperCase()}`,
      sku: p.sku,
      qty: req.qty,
      unit: `0x${p.retailPrice.toString(16)}`,
      retail: `0x${(p.retailPrice * BigInt(req.qty)).toString(16)}`,
      retailer: req.retailerPubkey,
      asset: "CKB",
    };
    const amount = p.brandShare * BigInt(req.qty);
    const inv = await this.node.newInvoice({
      amount,
      description: encodeTerms(terms),
      expirySeconds: config.checkoutTtlSeconds,
      finalExpiryDeltaMs: config.brandFinalExpiryMs,
    });
    db.prepare(
      "INSERT INTO brand_authorizations (payment_hash, brand_id, sku, qty, order_id, retailer, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Open', ?)",
    ).run(inv.invoice.data.payment_hash, this.profile.id, p.sku, req.qty, terms.order, req.retailerPubkey, amount.toString(), now());
    logEvent(null, "brand.authorized", { brand: this.profile.id, order: terms.order, hash: inv.invoice.data.payment_hash });
    return { invoiceAddress: inv.invoice_address, paymentHash: inv.invoice.data.payment_hash, terms, amount };
  }

  async status(hash: Hex): Promise<InvoiceStatus | "unreachable"> {
    if (this.offline) return "unreachable";
    try {
      const s = (await this.node.getInvoice(hash)).status;
      db.prepare("UPDATE brand_authorizations SET status = ? WHERE payment_hash = ?").run(s, hash);
      return s;
    } catch (e) {
      if (e instanceof FiberRpcError && e.code === -1) return "unreachable";
      throw e;
    }
  }

  // How much more this brand can receive right now: the hub's side of the brand's channel.
  async receivable(): Promise<bigint> {
    if (this.offline) return 0n;
    const chans = await this.node.listChannels(this.hubPubkey());
    return chans
      .filter((c) => c.state.state_name === "ChannelReady" && c.enabled)
      .reduce((s, c) => s + big(c.remote_balance), 0n);
  }

  async earnings() {
    const chans = await this.node.listChannels(this.hubPubkey());
    const ready = chans.filter((c) => c.state.state_name === "ChannelReady");
    return {
      spendable: ready.reduce((s, c) => s + big(c.local_balance), 0n),
      receivable: ready.reduce((s, c) => s + big(c.remote_balance), 0n),
      channels: ready.map((c) => ({ id: c.channel_id, outpoint: fundingTx(c) })),
    };
  }

  async withdraw(hash: Hex) {
    const row = db.prepare("SELECT status FROM brand_authorizations WHERE payment_hash = ? AND brand_id = ?").get(hash, this.profile.id);
    if (!row) throw new BrandError("Unknown authorization");
    try {
      await this.node.cancelInvoice(hash);
    } catch (e) {
      if (!(e instanceof FiberRpcError) || !/cancel|paid|not found/i.test(e.message)) throw e;
    }
    await this.status(hash);
    logEvent(null, "brand.withdrawn", { brand: this.profile.id, hash });
  }

  sales() {
    return db
      .prepare("SELECT payment_hash, sku, qty, order_id, amount, status, created_at FROM brand_authorizations WHERE brand_id = ? ORDER BY created_at DESC LIMIT 200")
      .all(this.profile.id) as { payment_hash: string; sku: string; qty: number; order_id: string; amount: string; status: string; created_at: number }[];
  }

  products() {
    return PRODUCTS.filter((p) => p.brandId === this.profile.id && !p.scenarioOnly).map((p) => ({ ...p, available: this.available(p.sku) }));
  }
}

export function newOrderSecret(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}
