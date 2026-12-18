import { serve } from "@hono/node-server";
import { config, nodes } from "./config.js";
import { BrandAuthority } from "./brand/authority.js";
import { listBrands } from "./domain/catalog.js";
import { SettlementEngine } from "./orchestrator/engine.js";
import { storeCapacity } from "./orchestrator/liquidity.js";
import { CustomerWallet } from "./wallet/wallet.js";
import { startSteward } from "./orchestrator/steward.js";
import { buildApi } from "./api/server.js";
import { kvGet, kvSet, logEvent } from "./store/db.js";
import { backfillLedger, reconcileSale } from "./orchestrator/ledger.js";

async function waitForNodes() {
  for (let i = 0; i < 120; i++) {
    const up = await Promise.all(Object.values(nodes).map((n) => n.nodeInfo().then(() => true, () => false)));
    if (up.every(Boolean)) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Fiber nodes did not come up");
}

async function main() {
  await waitForNodes();
  let hubPubkey = "";
  const brands = new Map<string, BrandAuthority>(listBrands().map((b) => [b.id, new BrandAuthority(b, nodes[b.node], () => hubPubkey)]));
  const engine = new SettlementEngine(nodes.retailer, nodes.hub, brands);
  await engine.init();
  hubPubkey = engine.hubPubkey;
  for (const b of brands.values()) await b.init();
  const wallet = new CustomerWallet(nodes.wallet, brands, engine);
  await wallet.init();

  if (!kvGet("store_committed")) {
    const cap = await storeCapacity(nodes.retailer, hubPubkey).catch(() => null);
    if (cap && cap.channels.length) kvSet("store_committed", (process.env.STORE_COMMITTED_SHANNONS ?? cap.outbound.toString()));
  }

  // Nodes do not always redial the hub after a restart or network drop; keep every role connected.
  const keepPeers = async () => {
    for (const [role, node] of Object.entries(nodes)) {
      if (role === "hub") continue;
      try {
        const peers = await node.listPeers();
        if (!peers.some((p) => p.pubkey === hubPubkey)) {
          await node.call("connect_peer", { address: config.hubP2pAddr, pubkey: hubPubkey });
          logEvent(null, "peer.reconnected", { role });
        }
      } catch (e) {
        logEvent(null, "peer.reconnect_failed", { role, message: (e as Error).message });
      }
    }
  };
  await keepPeers();
  setInterval(() => void keepPeers(), 20_000);

  let steward: ReturnType<typeof startSteward> | null = null;
  engine.onSettled = (s) => reconcileSale(s, { wallet: nodes.wallet, retailer: nodes.retailer, brands });
  void backfillLedger({ wallet: nodes.wallet, retailer: nodes.retailer, brands });
  engine.start();
  if (process.env.DEMO_RECYCLE !== "off") {
    steward = startSteward({ wallet: nodes.wallet, retailer: nodes.retailer, upstream: nodes.upstream, brands, hubPubkey, floor: config.stewardFloor });
  }
  logEvent(null, "service.started", { network: config.network });
  serve({ fetch: buildApi({ engine, wallet, brands, steward: () => steward, makeBrand: (b) => new BrandAuthority(b, nodes[b.node], () => hubPubkey) }).fetch, port: config.port });
  console.log(`tillshare settlement on :${config.port} (${config.network})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
