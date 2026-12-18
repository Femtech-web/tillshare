import { big, type FiberNode, type Hex } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import type { Sale } from "../domain/sale.js";
import { db, logEvent, now } from "../store/db.js";

interface Deps {
  wallet: FiberNode;
  retailer: FiberNode;
  brands: Map<string, BrandAuthority>;
}

// Records each settled sale's money movements from the nodes themselves, not from Tillshare's own
// bookkeeping: what the customer was debited, what the brand's node marked paid, what the store paid
// in routing fees, and the resulting margins.
export async function reconcileSale(s: Sale, d: Deps) {
  const hash = s.payment_hash as Hex;
  const store = await d.retailer.getPayment(hash);
  if (store.status !== "Success") return;
  const brandInv = await d.brands.get(s.brand_id)!.node.getInvoice(hash);
  db.prepare("UPDATE brand_authorizations SET status = ? WHERE payment_hash = ?").run(brandInv.status, hash);
  const customer = await d.wallet.getPayment(hash).catch(() => null);
  const invoiceAmount = BigInt(s.retail_amount);
  const brandReceipt = big(brandInv.invoice.amount);
  const storeFee = big(store.fee);
  const customerFee = customer?.status === "Success" ? big(customer.fee) : null;
  const gross = invoiceAmount - brandReceipt;
  db.prepare(
    `INSERT INTO ledger (sale_id, payment_hash, invoice_amount, customer_fee, customer_debit, brand_receipt, store_fee, gross_margin, net_margin, payer, brand_node_status, reconciled_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(sale_id) DO UPDATE SET customer_fee = excluded.customer_fee, customer_debit = excluded.customer_debit, brand_receipt = excluded.brand_receipt,
       store_fee = excluded.store_fee, gross_margin = excluded.gross_margin, net_margin = excluded.net_margin, payer = excluded.payer,
       brand_node_status = excluded.brand_node_status, reconciled_at = excluded.reconciled_at`,
  ).run(
    s.id,
    hash,
    invoiceAmount.toString(),
    customerFee?.toString() ?? null,
    customerFee === null ? null : (invoiceAmount + customerFee).toString(),
    brandReceipt.toString(),
    storeFee.toString(),
    gross.toString(),
    (gross - storeFee).toString(),
    customer ? "demo-wallet" : "external",
    brandInv.status,
    now(),
  );
}

export async function backfillLedger(d: Deps) {
  const missing = db
    .prepare("SELECT * FROM sales s WHERE s.state = 'settled' AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.sale_id = s.id) ORDER BY created_at")
    .all() as unknown as Sale[];
  for (const s of missing) {
    await reconcileSale(s, d).catch((e) => logEvent(s.id, "ledger.reconcile_failed", { message: (e as Error).message }));
  }
}

export function ledgerTotals() {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS sales,
        COALESCE(SUM(CAST(invoice_amount AS INTEGER)), 0) AS volume,
        COALESCE(SUM(CAST(brand_receipt AS INTEGER)), 0) AS brand_receipts,
        COALESCE(SUM(CAST(gross_margin AS INTEGER)), 0) AS gross,
        COALESCE(SUM(CAST(store_fee AS INTEGER)), 0) AS store_fees,
        COALESCE(SUM(CAST(net_margin AS INTEGER)), 0) AS net,
        COALESCE(SUM(CAST(customer_fee AS INTEGER)), 0) AS customer_fees,
        SUM(CASE WHEN customer_fee IS NULL THEN 1 ELSE 0 END) AS external_payers,
        SUM(CASE WHEN brand_node_status = 'Paid' THEN 1 ELSE 0 END) AS brand_paid_confirmed
       FROM ledger`,
    )
    .get() as Record<string, number>;
  const b = (k: string) => BigInt(r[k] ?? 0);
  return {
    sales: b("sales"),
    volume: b("volume"),
    brand_receipts: b("brand_receipts"),
    gross: b("gross"),
    store_fees: b("store_fees"),
    net: b("net"),
    customer_fees: b("customer_fees"),
    external_payers: b("external_payers"),
    brand_paid_confirmed: b("brand_paid_confirmed"),
  };
}

export function ledgerRows(brandId?: string) {
  return db
    .prepare(
      `SELECT l.*, s.order_id, s.sku, s.qty, s.brand_id, s.created_at FROM ledger l JOIN sales s ON s.id = l.sale_id
       ${brandId ? "WHERE s.brand_id = ?" : ""} ORDER BY s.created_at DESC`,
    )
    .all(...(brandId ? [brandId] : [])) as Record<string, string | number | null>[];
}
