// Runs Tillshare's real settlement engine against real Fiber v0.10.1 testnet nodes and injects faults by stopping and
// starting node processes, losing an RPC response, and restarting the engine. Nothing is mocked except where noted.
// Needs four local nodes with channels customer→store and store→brand (see docs/operations.md).
// Usage: DATA_DIR=$(mktemp -d) EXP_DIR=<nodes dir> npx tsx engine-faults.ts <out.jsonl>
import { appendFileSync, readFileSync } from "node:fs";
import { execSync, spawn } from "node:child_process";
import { FiberNode, big, type Hex } from "../../services/settlement/src/fiber/rpc.js";
import { config, retailerFinalExpiryMs } from "../../services/settlement/src/config.js";
import { BrandAuthority } from "../../services/settlement/src/brand/authority.js";
import { SettlementEngine } from "../../services/settlement/src/orchestrator/engine.js";
import { brandById } from "../../services/settlement/src/domain/catalog.js";
import { getSale, saleEvents, TERMINAL, type Sale } from "../../services/settlement/src/domain/sale.js";
import { expiresAt } from "../../services/settlement/src/domain/verify.js";

const EXP = process.env.EXP_DIR!;
const out = process.argv[2]!;
const PORTS = { cust: 8461, store: 8462, brand: 8463 } as const;
const node = (role: keyof typeof PORTS) => new FiberNode(role, `http://127.0.0.1:${PORTS[role]}`, "Fibt", 15_000);
const cust = node("cust");
const store = node("store");
const brandNode = node("brand");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (event: string, data: Record<string, unknown> = {}) => {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data }, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  appendFileSync(out, line + "\n");
  console.log(line.slice(0, 260));
};

function stopNode(role: keyof typeof PORTS) {
  try {
    execSync(`pkill -f "nodes/${role}/config.yml"`);
  } catch {}
}
async function startNode(role: keyof typeof PORTS) {
  spawn(`${EXP}/dl/fnn`, ["-c", `${EXP}/nodes/${role}/config.yml`, "-d", `${EXP}/nodes/${role}`], {
    env: { ...process.env, FIBER_SECRET_KEY_PASSWORD: readFileSync(`${EXP}/password`, "utf8").trim() },
    detached: true,
    stdio: "ignore",
  }).unref();
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    if (await node(role).nodeInfo().then(() => true, () => false)) break;
  }
  // Nodes don't always redial after a restart.
  const storeKey = "02b420002733637237af77dd0bdd0b73ecfbda77f98f3a76a4502d447514f0109e";
  if (role !== "store") await node(role).call("connect_peer", { address: "/ip4/127.0.0.1/tcp/8262", pubkey: storeKey }).catch(() => undefined);
  else for (const r of ["cust", "brand"] as const) await node(r).call("connect_peer", { address: "/ip4/127.0.0.1/tcp/8262", pubkey: storeKey }).catch(() => undefined);
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const chans = await store.listChannels().catch(() => []);
    if (chans.length >= 2 && chans.every((c) => c.state.state_name === "ChannelReady" && c.enabled !== false)) break;
  }
  await sleep(3000);
}

let engine: SettlementEngine;
let brand: BrandAuthority;
async function newEngine() {
  brand = new BrandAuthority(brandById("brand-a")!, brandNode, () => engine.hubPubkey);
  await brand.init();
  engine = new SettlementEngine(store, cust, new Map([["brand-a", brand]]));
  await engine.init();
}

async function settleLoop(id: string, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await engine.advance(id).catch((e) => log("advance_error", { message: (e as Error).message }));
    const s = getSale(id)!;
    if (TERMINAL.includes(s.state)) return s;
    await sleep(500);
  }
  return getSale(id)!;
}

async function waitHeld(s: Sale) {
  for (let i = 0; i < 60; i++) {
    const inv = await store.getInvoice(s.payment_hash as Hex).catch(() => null);
    if (inv?.status === "Received") return inv;
    await sleep(250);
  }
  return null;
}

async function expiries(s: Sale) {
  const inv = await store.getInvoice(s.payment_hash as Hex);
  const bInv = await brandNode.getInvoice(s.payment_hash as Hex).catch(() => null);
  const custChan = (await store.listChannels(engine.hubPubkey))[0];
  const tlc = custChan?.pending_tlcs.find((t) => t.payment_hash === s.payment_hash);
  return {
    store_invoice_expires: new Date(expiresAt(inv.invoice)).toISOString(),
    brand_invoice_expires: bInv ? new Date(expiresAt(bInv.invoice)).toISOString() : null,
    customer_tlc_expires: tlc ? new Date(Number(big(tlc.expiry))).toISOString() : null,
  };
}

function summary(s: Sale) {
  return { order: s.order_id, state: s.state, failure: s.failure, events: saleEvents(s.id).map((e) => e.type) };
}

async function customerResult(s: Sale) {
  const p = await cust.getPayment(s.payment_hash as Hex).catch(() => null);
  return p?.status ?? "none";
}

const cases: [string, string, () => Promise<Record<string, unknown>>][] = [
  [
    "normal",
    "Customer pays; brand is paid; store collects",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      await waitHeld(s);
      const exp = await expiries(s);
      const end = await settleLoop(s.id);
      const paying = saleEvents(s.id).find((e) => e.type === "paying_brand");
      return { pass: end.state === "settled" && (await customerResult(s)) === "Success", ...exp, brand_leg_limit_ms: paying?.data?.tlc_expiry_limit_ms, sale: summary(end) };
    },
  ],
  [
    "store-node-down-while-held",
    "Store's node stops after the customer's payment is held; the engine must wait, not refund; it completes after restart",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      await waitHeld(s);
      await engine.advance(s.id); // held
      stopNode("store");
      await sleep(2000);
      for (let i = 0; i < 4; i++) await engine.advance(s.id).catch(() => undefined);
      const during = getSale(s.id)!.state;
      await startNode("store");
      const end = await settleLoop(s.id);
      return { pass: !TERMINAL.includes(during as never) && end.state === "settled", state_while_down: during, sale: summary(end), customer: await customerResult(s) };
    },
  ],
  [
    "lost-send-response",
    "The store's request to pay the brand reaches its node but the response is lost; the engine must reconcile from the node",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      await waitHeld(s);
      const real = store.sendPayment.bind(store);
      // Fault injection at the client: the call is made for real, then its answer is thrown away.
      store.sendPayment = (async (p: Parameters<typeof real>[0]) => {
        await real(p);
        throw new Error("store.send_payment: unreachable (response lost)");
      }) as typeof store.sendPayment;
      const end = await settleLoop(s.id);
      store.sendPayment = real;
      return { pass: end.state === "settled", sale: summary(end), send_error_logged: saleEvents(s.id).some((e) => e.type === "brand_leg.send_error") };
    },
  ],
  [
    "engine-restart-after-brand-paid",
    "The engine process restarts between paying the brand and collecting; a new engine on the same records must collect",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      await waitHeld(s);
      // Drive one step at a time until the brand is paid, then abandon this engine.
      for (let i = 0; i < 40 && getSale(s.id)!.state !== "brand_paid"; i++) {
        const cur = getSale(s.id)!;
        await (engine as unknown as { step(x: Sale): Promise<Sale | null> }).step(cur).catch(() => null);
        await sleep(300);
      }
      const before = getSale(s.id)!.state;
      await newEngine();
      const end = await settleLoop(s.id);
      return { pass: before === "brand_paid" && end.state === "settled", state_at_restart: before, sale: summary(end) };
    },
  ],
  [
    "brand-node-down-after-receiving",
    "The brand's node stops right after the store's payment is sent; the sale must wait and then resolve safely",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      await waitHeld(s);
      const real = store.sendPayment.bind(store);
      store.sendPayment = (async (p: Parameters<typeof real>[0]) => {
        const r = await real(p);
        stopNode("brand");
        return r;
      }) as typeof store.sendPayment;
      await engine.advance(s.id);
      store.sendPayment = real;
      await sleep(3000);
      const outbound = (await store.listChannels()).flatMap((c) => c.pending_tlcs.filter((t) => t.payment_hash === s.payment_hash && "Outbound" in t.status));
      const during = getSale(s.id)!.state;
      await startNode("brand");
      const end = await settleLoop(s.id, 90_000);
      return {
        pass: ["settled", "refunded"].includes(end.state) && !(end.state === "refunded" && (await brandNode.getInvoice(s.payment_hash as Hex)).status === "Paid"),
        state_while_down: during,
        outgoing_tlc_expires: outbound[0] ? new Date(Number(big(outbound[0].expiry))).toISOString() : null,
        sale: summary(end),
        brand_invoice: (await brandNode.getInvoice(s.payment_hash as Hex)).status,
        customer: await customerResult(s),
      };
    },
  ],
  [
    "brand-withdraws-after-hold",
    "The brand withdraws after the customer pays; the store must not collect and the customer's payment must be released",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      await waitHeld(s);
      await brandNode.cancelInvoice(s.payment_hash as Hex);
      const end = await settleLoop(s.id);
      await sleep(2000);
      return { pass: end.state === "refunded" && (await customerResult(s)) === "Failed", sale: summary(end), customer: await customerResult(s), store_invoice: (await store.getInvoice(s.payment_hash as Hex)).status };
    },
  ],
  [
    "customer-lock-too-short",
    "A customer wallet offers a lock shorter than the store invoice requires; nothing may be held or collected",
    async () => {
      const s = await engine.createCheckout("HAL-CUP-01", 1);
      const sent = await cust.sendPayment({ invoice: s.retailer_invoice, tlcExpiryLimitMs: 3 * 3_600_000 }).then((p) => p.status, (e) => `refused: ${(e as Error).message}`);
      await sleep(4000);
      const inv = await store.getInvoice(s.payment_hash as Hex);
      await engine.advance(s.id);
      return {
        pass: inv.status !== "Received" && inv.status !== "Paid" && (await customerResult(s)) !== "Success",
        store_invoice_final_expiry_delta_ms: retailerFinalExpiryMs,
        customer_send: sent,
        customer: await customerResult(s),
        store_invoice: inv.status,
        sale_state: getSale(s.id)!.state,
      };
    },
  ],
];

async function main() {
  await newEngine();
  log("setup", { engine: "SettlementEngine (production code)", nodes: "fnn v0.10.1, CKB testnet", hub_role_played_by: "customer node", safety_margin_ms: config.safetyMarginMs });
  for (const [id, what, run] of cases) {
    const t0 = Date.now();
    try {
      const r = await run();
      log("case", { id, what, ms: Date.now() - t0, ...r });
    } catch (e) {
      log("case", { id, what, pass: false, error: (e as Error).message });
    }
    await sleep(2000);
  }
}

main().then(() => process.exit(0));
