import { big, FiberRpcError, type Hex } from "../fiber/rpc.js";
import { db, logEvent, now, tx } from "../store/db.js";
import { BrandError, type BrandAuthority } from "./authority.js";

// A brand paying its supplier from sale proceeds. The amount and the most the routing fee may cost are reserved in one
// transaction before anything is sent, so two payments can't both spend the same balance; the fee cap is also passed to fnn.
// A payment is sent at most once per invoice, an unclear send is settled by the node's own record, and a restock is applied
// once, when the node reports the payment succeeded.

export const supplierFeeCap = (amount: bigint) => amount / 200n + 1_000_000n;

const PENDING = ["Created", "Inflight"];

interface Row {
  payment_hash: Hex;
  brand_id: string;
  amount: string;
  status: string;
  fee: string | null;
  fee_cap: string | null;
  restock_sku: string | null;
  restock_units: number | null;
  restocked_at: number | null;
  created_at: number;
}

const rowOf = (hash: string) => db.prepare("SELECT * FROM upstream_payments WHERE payment_hash = ?").get(hash) as unknown as Row | undefined;

/** Amount plus fee cap of this brand's supplier payments that haven't finished. */
export function pendingReserved(brandId: string): bigint {
  const r = db
    .prepare(
      "SELECT COALESCE(SUM(CAST(amount AS INTEGER) + CAST(COALESCE(fee_cap, '0') AS INTEGER)), 0) AS n FROM upstream_payments WHERE brand_id = ? AND status IN ('Created', 'Inflight')",
    )
    .get(brandId) as { n: number };
  return BigInt(r.n);
}

function record(hash: string, status: string, fee: bigint | null) {
  tx(() => {
    db.prepare("UPDATE upstream_payments SET status = ?, fee = COALESCE(?, fee), updated_at = ? WHERE payment_hash = ?").run(status, fee?.toString() ?? null, now(), hash);
    const claimed = db
      .prepare("UPDATE upstream_payments SET restocked_at = ? WHERE payment_hash = ? AND status = 'Success' AND restock_sku IS NOT NULL AND restocked_at IS NULL")
      .run(now(), hash);
    if (claimed.changes === 1) {
      const r = rowOf(hash)!;
      db.prepare("UPDATE products SET stock = stock + ? WHERE sku = ?").run(r.restock_units, r.restock_sku);
      logEvent(null, "brand.restocked", { brand: r.brand_id, sku: r.restock_sku, units: r.restock_units, paid_with: hash });
    }
  });
}

const notFound = (e: unknown) => e instanceof FiberRpcError && e.code !== -1 && /not found|no payment|does not exist/i.test(e.message);

/** Reads the node's record of one payment. "missing" means the node has never seen it; null means the node couldn't be asked. */
async function nodeStatus(brand: BrandAuthority, hash: Hex): Promise<{ status: string; fee: bigint } | "missing" | null> {
  try {
    const p = await brand.node.getPayment(hash);
    return { status: p.status, fee: big(p.fee) };
  } catch (e) {
    return notFound(e) ? "missing" : null;
  }
}

/** Brings this brand's unfinished supplier payments up to date from its node. */
export async function reconcileUpstream(brand: BrandAuthority, olderThanMs = 0) {
  const open = db
    .prepare(`SELECT * FROM upstream_payments WHERE brand_id = ? AND status IN (${PENDING.map(() => "?").join(",")}) AND created_at <= ?`)
    .all(brand.profile.id, ...PENDING, now() - olderThanMs) as unknown as Row[];
  for (const r of open) {
    const s = await nodeStatus(brand, r.payment_hash);
    if (s === "missing") {
      if (now() - r.created_at > 60_000) record(r.payment_hash, "Failed", null);
    } else if (s) record(r.payment_hash, s.status, s.fee);
  }
}

function summary(r: Row) {
  return {
    status: r.status,
    fee: big(r.fee ?? "0"),
    payment_hash: r.payment_hash,
    restocked: r.restocked_at && r.restock_sku ? { sku: r.restock_sku, units: r.restock_units ?? 0 } : null,
  };
}

export async function payUpstream(
  brand: BrandAuthority,
  p: { invoice: string; hash: Hex; amount: bigint; note: string; restock?: { sku: string; units: number }; waitMs?: number },
) {
  const seen = rowOf(p.hash);
  if (seen) {
    if (seen.brand_id !== brand.profile.id) throw new BrandError("That invoice belongs to another payment");
    await reconcileUpstream(brand);
    return { ...summary(rowOf(p.hash)!), repeated: true };
  }
  const before = await brand.earnings();
  const feeCap = supplierFeeCap(p.amount);
  const repeated = tx(() => {
    if (rowOf(p.hash)) return true;
    const available = brand.shared ? brand.ledgerBalance() : before.spendable - pendingReserved(brand.profile.id);
    if (available < p.amount + feeCap) {
      throw new BrandError(`Not enough earned proceeds: this needs the invoice plus up to ${(Number(feeCap) / 1e8).toFixed(3)} CKB in routing fees`);
    }
    db.prepare(
      "INSERT INTO upstream_payments (payment_hash, brand_id, amount, note, status, fee_cap, restock_sku, restock_units, before_receivable, created_at, updated_at) VALUES (?, ?, ?, ?, 'Created', ?, ?, ?, ?, ?, ?)",
    ).run(p.hash, brand.profile.id, p.amount.toString(), p.note, feeCap.toString(), p.restock?.sku ?? null, p.restock?.units ?? null, before.receivable.toString(), now(), now());
    return false;
  });
  if (repeated) return { ...summary(rowOf(p.hash)!), repeated: true };

  let sendFailed = false;
  try {
    await brand.node.sendPayment({ invoice: p.invoice, maxFeeAmount: feeCap });
  } catch (e) {
    sendFailed = true;
    logEvent(null, "upstream.send_error", { brand: brand.profile.id, hash: p.hash, error: (e as Error).message });
  }
  const deadline = now() + (p.waitMs ?? 15_000);
  for (;;) {
    const s = await nodeStatus(brand, p.hash);
    if (s === "missing" && sendFailed) {
      record(p.hash, "Failed", null);
      break;
    }
    if (s && s !== "missing") {
      record(p.hash, s.status, s.fee);
      if (!PENDING.includes(s.status)) break;
    }
    if (now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const after = await brand.earnings().catch(() => before);
  db.prepare("UPDATE upstream_payments SET after_receivable = ? WHERE payment_hash = ?").run(after.receivable.toString(), p.hash);
  return { ...summary(rowOf(p.hash)!), before, after, repeated: false };
}
