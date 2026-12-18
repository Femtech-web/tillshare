// B1 experiment on real testnet nodes: does a store's hold on the customer's payment survive a brand payment that is
// delayed past the 15-minute checkout window? Raw fnn RPC only, so it tests Fiber itself rather than Tillshare's engine.
// Run inside the testnet machine: cd /app/services/settlement && npx tsx /path/hold-expiry.ts > out.jsonl
import { createHash, randomBytes } from "node:crypto";
import { config, nodes, retailerFinalExpiryMs } from "../../services/settlement/src/config.js";
import { big, type Hex } from "../../services/settlement/src/fiber/rpc.js";

const wallet = nodes.wallet;
const store = nodes.retailer;
const brand = nodes.pilot; // plays a brand that receives the store's payment but holds back the secret
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
const safe = async <T>(f: () => Promise<T>) => {
  try {
    return await f();
  } catch (e) {
    return { error: (e as Error).message };
  }
};

interface Variant {
  name: string;
  storeExpirySeconds: number;
  preimage: Hex;
  hash: Hex;
}

const variant = (name: string, storeExpirySeconds: number): Variant => {
  const pre = randomBytes(32);
  return { name, storeExpirySeconds, preimage: `0x${pre.toString("hex")}`, hash: `0x${createHash("sha256").update(pre).digest("hex")}` };
};

async function incoming(hash: Hex, hubPubkey: string) {
  for (const c of await store.listChannels(hubPubkey)) {
    const t = c.pending_tlcs.find((x) => x.payment_hash === hash && "Inbound" in x.status);
    if (t) return { expiry: Number(big(t.expiry)), status: (t.status as { Inbound: string }).Inbound };
  }
  return null;
}

async function snapshot(v: Variant, hubPubkey: string) {
  return {
    variant: v.name,
    store_invoice: (await safe(() => store.getInvoice(v.hash))) as { status?: string },
    customer_payment: (await safe(() => wallet.getPayment(v.hash))) as { status?: string },
    store_to_brand: (await safe(() => store.getPayment(v.hash))) as { status?: string },
    brand_invoice: (await safe(() => brand.getInvoice(v.hash))) as { status?: string },
    held_tlc: await incoming(v.hash, hubPubkey),
  };
}

const brief = (s: Awaited<ReturnType<typeof snapshot>>) => ({
  variant: s.variant,
  store_invoice: s.store_invoice.status ?? s.store_invoice,
  customer_payment: s.customer_payment.status ?? s.customer_payment,
  store_to_brand: s.store_to_brand.status ?? s.store_to_brand,
  brand_invoice: s.brand_invoice.status ?? s.brand_invoice,
  held_tlc: s.held_tlc,
});

async function main() {
  const hubPubkey = (await nodes.hub.nodeInfo()).pubkey;
  const brandInfo = await brand.nodeInfo();
  log("start", { fnn: brandInfo.version, commit: brandInfo.commit_hash, safety_margin_ms: config.safetyMarginMs });

  // C: a checkout that expires before the customer pays must refuse the payment.
  const c = variant("C-expired-before-payment", 60);
  const cInv = await store.newInvoice({ amount: 100_000_000n, paymentHash: c.hash, description: "Tillshare B1 experiment C", expirySeconds: 60, finalExpiryDeltaMs: retailerFinalExpiryMs });

  const held: Variant[] = [variant("A-store-invoice-15min", 900), variant("B-store-invoice-24h", 86_400)];
  const t0 = Date.now();
  for (const v of held) {
    const brandInv = await brand.newInvoice({ amount: 100_000_000n, paymentHash: v.hash, description: `Tillshare B1 experiment ${v.name} brand`, expirySeconds: 7_200 });
    const storeInv = await store.newInvoice({
      amount: 200_000_000n,
      paymentHash: v.hash,
      description: `Tillshare B1 experiment ${v.name} store`,
      expirySeconds: v.storeExpirySeconds,
      finalExpiryDeltaMs: retailerFinalExpiryMs,
    });
    log("invoices", { variant: v.name, hash: v.hash, store_expiry_s: v.storeExpirySeconds, brand_invoice: brandInv.invoice_address, store_invoice: storeInv.invoice_address });
    await wallet.sendPayment({ invoice: storeInv.invoice_address, tlcExpiryLimitMs: config.customerLockCapMs });
    let tlc = null;
    for (let i = 0; i < 60 && !tlc; i++) {
      await sleep(500);
      tlc = await incoming(v.hash, hubPubkey);
    }
    if (!tlc) throw new Error(`${v.name}: customer payment never held`);
    const limit = tlc.expiry - Date.now() - config.safetyMarginMs;
    log("held", { variant: v.name, tlc_expiry: new Date(tlc.expiry).toISOString(), store_invoice_expires: new Date(Date.now() + v.storeExpirySeconds * 1000).toISOString(), brand_leg_limit_ms: limit });
    await store.sendPayment({ invoice: brandInv.invoice_address, tlcExpiryLimitMs: limit });
  }
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const s = await Promise.all(held.map((v) => brand.getInvoice(v.hash)));
    if (s.every((x) => x.status === "Received")) break;
  }
  log("brand_received_and_holding", { snapshots: await Promise.all(held.map(async (v) => brief(await snapshot(v, hubPubkey)))) });

  await sleep(75_000);
  log("C_attempt_after_expiry", { result: await safe(() => wallet.sendPayment({ invoice: cInv.invoice_address, tlcExpiryLimitMs: config.customerLockCapMs })) });
  await sleep(5_000);
  log("C_result", { customer_payment: await safe(() => wallet.getPayment(c.hash)), store_invoice: ((await safe(() => store.getInvoice(c.hash))) as { status?: string }).status });

  // Hold the brand back until well past the 15-minute store invoice expiry.
  while (Date.now() - t0 < 16.5 * 60_000) {
    await sleep(60_000);
    log("waiting", { elapsed_s: Math.round((Date.now() - t0) / 1000), snapshots: await Promise.all(held.map(async (v) => brief(await snapshot(v, hubPubkey)))) });
  }

  // The brand goes briefly offline, releases its secret while disconnected, then reconnects (the service's peer keeper redials).
  log("brand_disconnect", { result: await safe(() => brand.disconnectPeer(hubPubkey)) });
  for (const v of held) log("brand_releases_secret_while_offline", { variant: v.name, result: await safe(() => brand.settleInvoice(v.hash, v.preimage)) });
  for (let i = 0; i < 90; i++) {
    await sleep(2_000);
    const s = await Promise.all(held.map((v) => store.getPayment(v.hash).catch(() => null)));
    if (s.every((p) => p && (p.status === "Success" || p.status === "Failed"))) break;
  }
  log("after_reconnect", { snapshots: await Promise.all(held.map(async (v) => brief(await snapshot(v, hubPubkey)))) });

  // The store now knows the secret and tries to collect the customer's payment.
  for (const v of held) {
    const pay = await safe(() => store.getPayment(v.hash));
    log("store_collects", { variant: v.name, preimage_known: !!(pay as { payment_preimage?: string }).payment_preimage, result: await safe(() => store.settleInvoice(v.hash, v.preimage)) });
  }
  await sleep(8_000);
  log("final", { snapshots: await Promise.all(held.map(async (v) => brief(await snapshot(v, hubPubkey)))) });
}

main().catch((e) => {
  log("error", { message: (e as Error).message });
  process.exit(1);
});
