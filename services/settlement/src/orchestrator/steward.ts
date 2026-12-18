import { big, type FiberNode } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { kvGet, logEvent } from "../store/db.js";

const CKB = 100_000_000n;

// Demo operations only: the six nodes are ours, so money that ends up with the demo brands, store and
// supplier is periodically returned to the demo wallet so judges can keep buying. Real brands keep
// their earnings. Every transfer is a real keysend and is logged as demo.recycle.
export function startSteward(opts: {
  wallet: FiberNode;
  retailer: FiberNode;
  upstream: FiberNode;
  brands: Map<string, BrandAuthority>;
  hubPubkey: string;
  floor?: bigint;
  intervalMs?: number;
}) {
  const floor = opts.floor ?? 2500n * CKB;
  let walletKey = "";

  const spendable = async (n: FiberNode) =>
    (await n.listChannels(opts.hubPubkey)).filter((c) => c.state.state_name === "ChannelReady").reduce((s, c) => s + big(c.local_balance), 0n);

  const send = async (from: FiberNode, label: string, amount: bigint) => {
    if (amount < 50n * CKB) return;
    try {
      const p = await from.sendPayment({ targetPubkey: walletKey, amount, keysend: true });
      logEvent(null, "demo.recycle", { from: label, amount: amount.toString(), hash: p.payment_hash });
    } catch (e) {
      logEvent(null, "demo.recycle_failed", { from: label, message: (e as Error).message });
    }
  };

  const run = async () => {
    walletKey ||= (await opts.wallet.nodeInfo()).pubkey;
    if ((await spendable(opts.wallet)) >= floor) return;
    for (const b of opts.brands.values()) {
      const s = await spendable(b.node).catch(() => 0n);
      await send(b.node, b.profile.id, (s * 7n) / 10n);
    }
    const committed = BigInt(kvGet("store_committed") ?? "0");
    const store = await spendable(opts.retailer).catch(() => 0n);
    if (committed > 0n && store > committed) await send(opts.retailer, "store-margin", store - committed);
    await send(opts.upstream, "upstream", ((await spendable(opts.upstream).catch(() => 0n)) * 7n) / 10n);
  };

  const tick = () => void run().catch((e) => logEvent(null, "demo.recycle_failed", { message: (e as Error).message }));
  tick();
  return setInterval(tick, opts.intervalMs ?? 10 * 60_000);
}
