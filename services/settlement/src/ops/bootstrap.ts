// Connects the demo nodes to the hub and opens the channel plan. Safe to re-run: existing channels are kept.
import { config, nodes, type Role } from "../config.js";
import { big, hex } from "../fiber/rpc.js";

const CKB = 100_000_000n;
const PLAN: { opener: Role; acceptor: Role; funding: bigint; acceptorFunding: bigint | null }[] = [
  { opener: "retailer", acceptor: "hub", funding: 1500n * CKB, acceptorFunding: 2000n * CKB },
  { opener: "wallet", acceptor: "hub", funding: 6000n * CKB, acceptorFunding: 100n * CKB },
  { opener: "hub", acceptor: "brand-a", funding: 2000n * CKB, acceptorFunding: null },
  { opener: "hub", acceptor: "brand-b", funding: 2000n * CKB, acceptorFunding: null },
  { opener: "hub", acceptor: "upstream", funding: 1000n * CKB, acceptorFunding: null },
  { opener: "hub", acceptor: "pilot", funding: 2000n * CKB, acceptorFunding: null },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const info = Object.fromEntries(await Promise.all(Object.entries(nodes).map(async ([r, n]) => [r, await n.nodeInfo()]))) as Record<
    Role,
    { pubkey: string; addresses: string[] }
  >;
  for (const [role, i] of Object.entries(info)) console.log(role, i.pubkey, i.addresses[0]);
  const hubAddr = process.env.HUB_P2P_ADDR ?? "/ip4/127.0.0.1/tcp/8231";
  for (const r of ["retailer", "wallet", "brand-a", "brand-b", "upstream", "pilot"] as Role[]) {
    await nodes[r].call("connect_peer", { address: hubAddr, pubkey: info.hub.pubkey }).catch((e) => console.log("connect", r, (e as Error).message));
  }
  await sleep(3000);
  // One channel at a time: each funder starts with a single faucet cell, so parallel opens conflict.
  for (const step of PLAN) {
    const peer = info[step.opener === "hub" ? step.acceptor : "hub"].pubkey;
    const live = async () => (await nodes[step.opener].listChannels(peer)).filter((c) => c.state.state_name !== "Closed");
    let mine = await live();
    if (!mine.some((c) => c.state.state_name === "ChannelReady") && !mine.length) {
      const r = await nodes[step.opener].call<{ temporary_channel_id: string }>("open_channel", {
        pubkey: peer,
        funding_amount: hex(step.funding),
        public: true,
      });
      console.log(`${step.opener} -> ${step.acceptor}: opening ${step.funding / CKB} CKB (${r.temporary_channel_id})`);
      if (step.acceptorFunding !== null) {
        for (let i = 0; i < 20; i++) {
          await sleep(1500);
          try {
            await nodes[step.acceptor].call("accept_channel", { temporary_channel_id: r.temporary_channel_id, funding_amount: hex(step.acceptorFunding) });
            console.log(`  accepted with ${step.acceptorFunding / CKB} CKB`);
            break;
          } catch (e) {
            if (!/No channel with temp id/.test((e as Error).message)) {
              console.log("  accept failed:", (e as Error).message);
              break;
            }
          }
        }
      }
    }
    for (let i = 0; i < 60; i++) {
      mine = await live();
      const st = mine.map((c) => c.state.state_name).join(",") || "none";
      console.log(new Date().toISOString(), `${step.opener}->${step.acceptor}: ${st}`);
      if (mine.some((c) => c.state.state_name === "ChannelReady")) break;
      if (!mine.length) {
        console.log("  channel vanished; check the funder's cells");
        break;
      }
      await sleep(10_000);
    }
  }
  console.log("network", config.network);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
