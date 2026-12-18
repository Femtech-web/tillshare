import { big, type FiberNode } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { kvGet, kvSet, logEvent, now } from "../store/db.js";
import { reservations } from "./liquidity.js";

const CKB = 100_000_000n;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface StewardRun {
  at: number;
  trigger: string;
  wallet_before: string;
  wallet_after: string;
  transfers: { from: string; amount: string; hash: string | null; status: string; error?: string }[];
}

// Demo operations only: the nodes are ours, so money that ends up with the demo brands, store and
// supplier is returned to the demo wallet so judges can keep buying. Real brands keep their earnings.
// Each transfer is a real keysend, followed to its final status. Pilot brands' balances are never touched.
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
  let running = false;

  const spendable = async (n: FiberNode) =>
    (await n.listChannels(opts.hubPubkey)).filter((c) => c.state.state_name === "ChannelReady").reduce((s, c) => s + big(c.local_balance), 0n);

  const send = async (from: FiberNode, label: string, amount: bigint, out: StewardRun["transfers"]) => {
    if (amount < 50n * CKB) return;
    try {
      const p = await from.sendPayment({ targetPubkey: walletKey, amount, keysend: true });
      let status = p.status;
      for (let i = 0; i < 60 && (status === "Created" || status === "Inflight"); i++) {
        await sleep(250);
        status = (await from.getPayment(p.payment_hash)).status;
      }
      out.push({ from: label, amount: amount.toString(), hash: p.payment_hash, status });
    } catch (e) {
      out.push({ from: label, amount: amount.toString(), hash: null, status: "Error", error: (e as Error).message });
    }
  };

  const run = async (trigger: string, force = false): Promise<StewardRun | null> => {
    if (running) return null;
    running = true;
    try {
      walletKey ||= (await opts.wallet.nodeInfo()).pubkey;
      const before = await spendable(opts.wallet);
      if (!force && before >= floor) return null;
      const transfers: StewardRun["transfers"] = [];
      for (const b of opts.brands.values()) {
        if (b.shared) continue;
        await send(b.node, b.profile.id, ((await spendable(b.node).catch(() => 0n)) * 7n) / 10n, transfers);
      }
      // The store keeps its committed capital plus everything reserved for sales in progress.
      const committed = BigInt(kvGet("store_committed") ?? "0");
      const store = await spendable(opts.retailer).catch(() => 0n);
      const keep = committed + reservations().outbound;
      if (committed > 0n && store > keep) await send(opts.retailer, "store-margin", store - keep, transfers);
      await send(opts.upstream, "upstream", ((await spendable(opts.upstream).catch(() => 0n)) * 7n) / 10n, transfers);
      const result: StewardRun = { at: now(), trigger, wallet_before: before.toString(), wallet_after: (await spendable(opts.wallet)).toString(), transfers };
      kvSet("steward_last", JSON.stringify(result));
      logEvent(null, "demo.recycle", result as unknown as Record<string, unknown>);
      return result;
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void run("schedule").catch((e) => logEvent(null, "demo.recycle_failed", { message: (e as Error).message })), opts.intervalMs ?? 10 * 60_000);
  void run("startup").catch(() => undefined);
  return { run, timer, last: () => JSON.parse(kvGet("steward_last") ?? "null") as StewardRun | null };
}
