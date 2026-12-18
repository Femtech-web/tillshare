import { config } from "../config.js";
import { big, type FiberNode } from "../fiber/rpc.js";
import { db } from "../store/db.js";

export interface CapacityCheck {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

const fmt = (s: bigint) => `${(Number(s) / 1e8).toLocaleString("en-US", { maximumFractionDigits: 2 })} CKB`;
const feeCeiling = (amount: bigint) => (amount * config.routingFeeCeilingPpm) / 1_000_000n + 1n;

// Money already promised to sales that are committed but whose Fiber legs have not moved balances yet.
export function reservations() {
  const held = db
    .prepare("SELECT COALESCE(SUM(CAST(brand_amount AS INTEGER)), 0) AS b FROM sales WHERE state = 'held'")
    .get() as { b: number };
  const committed = db
    .prepare(
      `SELECT COALESCE(SUM(CAST(s.retail_amount AS INTEGER)), 0) AS r, COALESCE(SUM(CAST(s.brand_amount AS INTEGER)), 0) AS b
       FROM sales s JOIN wallet_payments w ON w.sale_id = s.id WHERE s.state = 'awaiting_payment' AND w.status IN ('Created', 'Inflight')`,
    )
    .get() as { r: number; b: number };
  return { outbound: BigInt(held.b) + BigInt(committed.b), inbound: BigInt(committed.r) };
}

export async function storeCapacity(retailer: FiberNode, hubPubkey: string) {
  const chans = (await retailer.listChannels(hubPubkey)).filter((c) => c.state.state_name === "ChannelReady" && c.enabled);
  const outbound = chans.reduce((s, c) => s + big(c.local_balance), 0n);
  const inbound = chans.reduce((s, c) => s + big(c.remote_balance), 0n);
  const inFlightOut = chans.reduce((s, c) => s + big(c.offered_tlc_balance), 0n);
  const inFlightIn = chans.reduce((s, c) => s + big(c.received_tlc_balance), 0n);
  return { outbound, inbound, inFlightOut, inFlightIn, reserved: reservations(), channels: chans };
}

export async function precheck(opts: {
  retailer: FiberNode;
  hubPubkey: string;
  brandPubkey: string;
  brandAmount: bigint;
  retailAmount: bigint;
  brandReceivable: bigint | null;
  wallet?: { node: FiberNode; amount: bigint };
}): Promise<CapacityCheck[]> {
  const checks: CapacityCheck[] = [];
  const cap = await storeCapacity(opts.retailer, opts.hubPubkey);
  const needOut = opts.brandAmount + feeCeiling(opts.brandAmount);
  const freeOut = cap.outbound - cap.reserved.outbound;
  checks.push({
    id: "store-outbound",
    label: "Store can pay the brand first",
    pass: freeOut >= needOut,
    detail: `${fmt(freeOut)} free to pay brands; this sale needs ${fmt(needOut)}`,
  });
  const freeIn = cap.inbound - cap.reserved.inbound;
  checks.push({
    id: "store-inbound",
    label: "Store can receive your payment",
    pass: freeIn >= opts.retailAmount,
    detail: `${fmt(freeIn)} of receiving capacity; this sale needs ${fmt(opts.retailAmount)}`,
  });
  checks.push({
    id: "brand-inbound",
    label: "Brand can receive its share",
    pass: opts.brandReceivable !== null && opts.brandReceivable >= opts.brandAmount,
    detail:
      opts.brandReceivable === null
        ? "The brand did not report its receiving capacity"
        : `${fmt(opts.brandReceivable)} of receiving capacity; its share is ${fmt(opts.brandAmount)}`,
  });
  try {
    await opts.retailer.sendPayment({ targetPubkey: opts.brandPubkey, amount: opts.brandAmount, keysend: true, dryRun: true });
    checks.push({ id: "route", label: "Route to the brand", pass: true, detail: "The store's node found a route for the brand's share" });
  } catch (e) {
    checks.push({ id: "route", label: "Route to the brand", pass: false, detail: (e as Error).message.replace(/^[^:]+: /, "") });
  }
  if (opts.wallet) {
    const wc = (await opts.wallet.node.listChannels()).filter((c) => c.state.state_name === "ChannelReady");
    const bal = wc.reduce((s, c) => s + big(c.local_balance), 0n);
    const need = opts.wallet.amount + feeCeiling(opts.wallet.amount);
    checks.push({ id: "wallet", label: "Wallet balance", pass: bal >= need, detail: `${fmt(bal)} available` });
  }
  return checks;
}
