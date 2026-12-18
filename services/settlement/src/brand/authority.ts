import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { big, FiberNode, FiberRpcError, fundingTx, type Hex, type InvoiceStatus } from "../fiber/rpc.js";
import { type BrandProfile, isActiveRelationship, listProducts, productBySku } from "../domain/catalog.js";
import { encodeTerms, type SaleTerms } from "../domain/terms.js";
import { db, logEvent, now, tx } from "../store/db.js";

export class BrandError extends Error {}

const HOLDING = ["Reserving", "Open", "Received", "Paid"];

// The brand's own authority: it alone decides price, share, stock and which store may sell.
// Demo brands each have their own node. Pilot brands share Tillshare's pilot node on testnet, so their
// balances are a sub-ledger of that node, and the brand id is part of every signed authorization.
export class BrandAuthority {
  pubkey = "";
  offline = false;

  constructor(
    readonly profile: BrandProfile,
    readonly node: FiberNode,
    private readonly hubPubkey: () => string,
  ) {}

  get shared() {
    return this.profile.kind === "pilot";
  }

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
      .prepare(`SELECT COALESCE(SUM(qty), 0) AS n FROM brand_authorizations WHERE sku = ? AND status IN (${HOLDING.map(() => "?").join(",")})`)
      .get(sku, ...HOLDING) as { n: number };
    return p.stock - Number(used.n);
  }

  async authorize(req: { sku: string; qty: number; retailerPubkey: string; retailerId?: string }) {
    if (this.offline) throw new BrandError(`${this.profile.name} is offline`);
    const p = productBySku(req.sku);
    if (!p || p.brandId !== this.profile.id) throw new BrandError("Unknown product for this brand");
    if (!isActiveRelationship(this.profile.id, req.retailerId ?? "retailer")) throw new BrandError("This store is not authorized to sell this brand");
    const order = `TS-${randomBytes(5).toString("hex").toUpperCase()}`;
    const placeholder = `pending:${order}`;
    const amount = p.brandShare * BigInt(req.qty);
    // Reserve stock atomically before any node call, so concurrent checkouts cannot oversell.
    tx(() => {
      if (this.available(req.sku) < req.qty) throw new BrandError("Not enough consigned stock");
      db.prepare(
        "INSERT INTO brand_authorizations (payment_hash, brand_id, sku, qty, order_id, retailer, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Reserving', ?)",
      ).run(placeholder, this.profile.id, p.sku, req.qty, order, req.retailerPubkey, amount.toString(), now());
    });
    const terms: SaleTerms = {
      v: 1,
      order,
      brand: this.profile.id,
      sku: p.sku,
      qty: req.qty,
      unit: `0x${p.retailPrice.toString(16)}`,
      retail: `0x${(p.retailPrice * BigInt(req.qty)).toString(16)}`,
      retailer: req.retailerPubkey,
      asset: "CKB",
    };
    try {
      const inv = await this.node.newInvoice({
        amount,
        description: encodeTerms(terms),
        expirySeconds: config.checkoutTtlSeconds,
        finalExpiryDeltaMs: config.brandFinalExpiryMs,
      });
      db.prepare("UPDATE brand_authorizations SET payment_hash = ?, status = 'Open' WHERE payment_hash = ?").run(inv.invoice.data.payment_hash, placeholder);
      logEvent(null, "brand.authorized", { brand: this.profile.id, order, hash: inv.invoice.data.payment_hash });
      return { invoiceAddress: inv.invoice_address, paymentHash: inv.invoice.data.payment_hash, terms, amount };
    } catch (e) {
      db.prepare("DELETE FROM brand_authorizations WHERE payment_hash = ?").run(placeholder);
      throw e;
    }
  }

  async status(hash: Hex): Promise<InvoiceStatus | "unreachable"> {
    if (this.offline) return "unreachable";
    try {
      const s = (await this.node.getInvoice(hash)).status;
      db.prepare("UPDATE brand_authorizations SET status = ? WHERE payment_hash = ? AND brand_id = ?").run(s, hash, this.profile.id);
      return s;
    } catch (e) {
      if (e instanceof FiberRpcError && e.code === -1) return "unreachable";
      throw e;
    }
  }

  // Releases stock held by authorizations that can no longer be paid.
  async sweep() {
    db.prepare("DELETE FROM brand_authorizations WHERE brand_id = ? AND status = 'Reserving' AND created_at < ?").run(this.profile.id, now() - 120_000);
    const stale = db
      .prepare("SELECT payment_hash FROM brand_authorizations WHERE brand_id = ? AND status = 'Open' AND created_at < ?")
      .all(this.profile.id, now() - (config.checkoutTtlSeconds + 60) * 1000) as { payment_hash: Hex }[];
    for (const s of stale) await this.status(s.payment_hash).catch(() => undefined);
  }

  // How much more this brand can receive right now: the hub's side of the brand's channel.
  async receivable(): Promise<bigint> {
    if (this.offline) return 0n;
    const chans = await this.node.listChannels(this.hubPubkey());
    return chans.filter((c) => c.state.state_name === "ChannelReady" && c.enabled).reduce((s, c) => s + big(c.remote_balance), 0n);
  }

  // A pilot brand's balance is its own receipts minus its own supplier payments on the shared node, counting an unfinished
  // payment at its amount plus its fee cap.
  ledgerBalance() {
    const inflow = db.prepare("SELECT COALESCE(SUM(CAST(amount AS INTEGER)), 0) AS n FROM brand_authorizations WHERE brand_id = ? AND status = 'Paid'").get(this.profile.id) as { n: number };
    const outflow = db
      .prepare(
        "SELECT COALESCE(SUM(CAST(amount AS INTEGER) + CAST(COALESCE(CASE WHEN status = 'Success' THEN fee ELSE fee_cap END, '0') AS INTEGER)), 0) AS n FROM upstream_payments WHERE brand_id = ? AND status IN ('Success', 'Created', 'Inflight')",
      )
      .get(this.profile.id) as { n: number };
    return BigInt(inflow.n) - BigInt(outflow.n);
  }

  async earnings() {
    const chans = await this.node.listChannels(this.hubPubkey());
    const ready = chans.filter((c) => c.state.state_name === "ChannelReady");
    const nodeSpendable = ready.reduce((s, c) => s + big(c.local_balance), 0n);
    return {
      spendable: this.shared ? this.ledgerBalance() : nodeSpendable,
      receivable: ready.reduce((s, c) => s + big(c.remote_balance), 0n),
      custody: this.shared ? "pilot-node-subledger" : "own-node",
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
      .prepare("SELECT payment_hash, sku, qty, order_id, amount, status, created_at FROM brand_authorizations WHERE brand_id = ? AND status != 'Reserving' ORDER BY created_at DESC LIMIT 200")
      .all(this.profile.id) as { payment_hash: string; sku: string; qty: number; order_id: string; amount: string; status: string; created_at: number }[];
  }

  products() {
    return listProducts(this.profile.id).map((p) => ({ ...p, available: this.available(p.sku) }));
  }
}
