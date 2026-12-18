import { config, retailerFinalExpiryMs } from "../config.js";
import { big, type CkbInvoice, type FiberNode, type Hex, type InvoiceStatus } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { verifyCheckout, type TrustedBrand, type Verdict } from "../domain/verify.js";
import { getSale } from "../domain/sale.js";
import { precheck, type CapacityCheck } from "../orchestrator/liquidity.js";
import type { SettlementEngine } from "../orchestrator/engine.js";
import { db, logEvent, now } from "../store/db.js";

export class WalletError extends Error {}

export interface CheckoutArtifacts {
  brandInvoice: string;
  retailerInvoice: string;
}

// The customer's side. It verifies with its own node and with brand identities it pinned itself;
// nothing it trusts comes from the store. This demo wallet is operated by Tillshare on testnet.
export class CustomerWallet {

  constructor(
    readonly node: FiberNode,
    private readonly brands: Map<string, BrandAuthority>,
    private readonly engine: SettlementEngine,
  ) {}

  async init() {}

  // Brand keys the wallet trusts, read from the brand authorities themselves, never from the store.
  get trusted(): TrustedBrand[] {
    return [...this.brands.values()].filter((b) => b.pubkey).map((b) => b.identity());
  }

  private async parse(addr: string): Promise<CkbInvoice | { error: string }> {
    try {
      return await this.node.parseInvoice(addr);
    } catch (e) {
      return { error: (e as Error).message.replace(/^[^:]+: /, "") };
    }
  }

  private async brandStatusFor(inv: CkbInvoice | { error: string }): Promise<InvoiceStatus | "unreachable"> {
    if ("error" in inv) return "unreachable";
    const a = Object.assign({}, ...inv.data.attrs) as { payee_public_key?: string; description?: string };
    let brandId: string | undefined;
    try {
      brandId = JSON.parse(a.description ?? "{}").brand;
    } catch {}
    const brand = [...this.brands.values()].find((b) => b.pubkey === a.payee_public_key && (!brandId || b.profile.id === brandId));
    if (!brand) return "unreachable";
    return brand.status(inv.data.payment_hash);
  }

  async verifyArtifacts(a: CheckoutArtifacts): Promise<Verdict> {
    const [brandInvoice, retailerInvoice] = await Promise.all([this.parse(a.brandInvoice), this.parse(a.retailerInvoice)]);
    return verifyCheckout({
      brandInvoice,
      retailerInvoice,
      trustedBrands: this.trusted,
      brandStatus: await this.brandStatusFor(brandInvoice),
      now: now(),
      minRetailerHoldMs: config.brandFinalExpiryMs + config.hubExpiryDeltaMs + config.safetyMarginMs,
    });
  }

  async review(saleId: string): Promise<{ verdict: Verdict; capacity: CapacityCheck[]; payable: boolean }> {
    const sale = getSale(saleId);
    if (!sale) throw new WalletError("Unknown checkout");
    const verdict = await this.verifyArtifacts({ brandInvoice: sale.brand_invoice, retailerInvoice: sale.retailer_invoice });
    let capacity: CapacityCheck[] = [];
    if (verdict.ok && verdict.brand) {
      const brand = this.brands.get(verdict.brand.id)!;
      const receivable = await brand.receivable().catch(() => null);
      capacity = await precheck({
        retailer: this.engine.retailer,
        hubPubkey: this.engine.hubPubkey,
        brandPubkey: brand.pubkey,
        brandAmount: big(`0x${BigInt(sale.brand_amount).toString(16)}`),
        retailAmount: BigInt(sale.retail_amount),
        brandReceivable: receivable,
        wallet: { node: this.node, amount: BigInt(sale.retail_amount) },
      });
    }
    return { verdict, capacity, payable: verdict.ok && capacity.length > 0 && capacity.every((c) => c.pass) && sale.state === "awaiting_payment" };
  }

  async pay(saleId: string, client: string) {
    const existing = db.prepare("SELECT * FROM wallet_payments WHERE sale_id = ?").get(saleId);
    if (existing) return existing;
    const { verdict, capacity, payable } = await this.review(saleId);
    if (!payable) {
      logEvent(saleId, "wallet.refused", { checks: [...verdict.checks, ...capacity].filter((c) => !c.pass) });
      throw new WalletError("This checkout did not pass verification or capacity checks, so nothing was paid");
    }
    const sale = getSale(saleId)!;
    const t = now();
    // Claim the payment slot first so a double click or retry cannot send twice.
    const claim = db
      .prepare("INSERT OR IGNORE INTO wallet_payments (payment_hash, sale_id, status, client, created_at, updated_at) VALUES (?, ?, 'Created', ?, ?, ?)")
      .run(sale.payment_hash, saleId, client, t, t);
    if (claim.changes !== 1) return db.prepare("SELECT * FROM wallet_payments WHERE sale_id = ?").get(saleId);
    logEvent(saleId, "wallet.verified", { checks: verdict.checks.length, capacity: capacity.length });
    try {
      const p = await this.node.sendPayment({ invoice: sale.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      this.update(sale.payment_hash, p.status, p.fee);
      logEvent(saleId, "wallet.sent", { status: p.status, lock_cap_ms: config.customerLockCapMs });
    } catch (e) {
      this.update(sale.payment_hash, "Failed", null);
      logEvent(saleId, "wallet.send_failed", { message: (e as Error).message });
      throw new WalletError(`Payment could not start: ${(e as Error).message.replace(/^[^:]+: /, "")}`);
    }
    return db.prepare("SELECT * FROM wallet_payments WHERE sale_id = ?").get(saleId);
  }

  async refresh(hash: Hex) {
    try {
      const p = await this.node.getPayment(hash);
      this.update(hash, p.status, p.fee);
      return p;
    } catch {
      return null;
    }
  }

  private update(hash: string, status: string, fee: string | null) {
    db.prepare("UPDATE wallet_payments SET status = ?, fee = COALESCE(?, fee), updated_at = ? WHERE payment_hash = ?").run(status, fee, now(), hash);
  }
}

export const retailerHoldMs = retailerFinalExpiryMs;
