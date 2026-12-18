// Fresh-channel evidence batch on CKB testnet: four new nodes (customer, store, brand, supplier), three new channels,
// one consignment sale, one supplier payment, one safe failure, then cooperative closes. Writes an evidence bundle that
// scripts/verify/verify.py checks against public CKB data.
// Openers fund at least 200 CKB: the acceptor auto-accepts only if the opener's spendable amount (after its own 100 CKB reserve) is at least 100 CKB.
// Usage: FNN_CUST=http://127.0.0.1:8461 ... npx tsx evidence-batch.ts open|run|close <bundle.json>
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { big, FiberNode, type Hex } from "../../services/settlement/src/fiber/rpc.js";
import { encodeTerms, type SaleTerms } from "../../services/settlement/src/domain/terms.js";
import { verifyCheckout } from "../../services/settlement/src/domain/verify.js";

const CKB = 100_000_000n;
const HOUR = 3_600_000;
// Same settings as the hosted service: store invoices outlive the brand payment; customers cap their lock at 24 h.
const STORE_INVOICE_EXPIRY_S = 24 * 60 * 60;
const STORE_FINAL_EXPIRY_MS = 160 * 60_000 + 4 * HOUR + 4.5 * HOUR + HOUR;
const SAFETY_MARGIN_MS = 4.5 * HOUR;
const CUSTOMER_LOCK_CAP_MS = 24 * HOUR;

const node = (role: string) => new FiberNode(role, process.env[`FNN_${role.toUpperCase()}`] ?? "", "Fibt", 30_000);
const cust = node("cust");
const store = node("store");
const brand = node("brand");
const supp = node("supp");
const all = { customer: cust, store, brand, supplier: supp };

const [phase, file] = process.argv.slice(2) as ["open" | "run" | "close" | "status", string];
const bundle: Record<string, any> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const save = () => writeFileSync(file, JSON.stringify(bundle, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (m: string, d: unknown = "") => console.log(new Date().toISOString(), m, typeof d === "string" ? d : JSON.stringify(d, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

const PLAN = [
  { name: "C1 customer-store", opener: "customer", acceptor: "store", funding: 200n * CKB },
  { name: "C2 store-brand", opener: "store", acceptor: "brand", funding: 200n * CKB },
  { name: "C3 store-supplier", opener: "store", acceptor: "supplier", funding: 200n * CKB },
] as const;

async function channelBetween(a: FiberNode, bPubkey: string, includeClosed = false) {
  return (await a.listChannels(bPubkey, includeClosed))[0];
}

async function balances() {
  const out: Record<string, { local: string; remote: string; state: string; pending: number }> = {};
  for (const c of PLAN) {
    const ch = await channelBetween(all[c.opener], bundle.nodes[c.acceptor].pubkey);
    out[c.name] = { local: big(ch!.local_balance).toString(), remote: big(ch!.remote_balance).toString(), state: ch!.state.state_name, pending: ch!.pending_tlcs.length };
  }
  return out;
}

async function open() {
  bundle.network = "testnet";
  bundle.created_at = new Date().toISOString();
  bundle.nodes = {};
  for (const [role, n] of Object.entries(all)) {
    const info = await n.call<{ pubkey: string; version: string; commit_hash: string; default_funding_lock_script: { code_hash: string; hash_type: string; args: string } }>("node_info");
    bundle.nodes[role] = { pubkey: info.pubkey, fnn: `${info.version} ${info.commit_hash}`, funding_lock: info.default_funding_lock_script };
  }
  for (const c of PLAN) {
    const existing = await channelBetween(all[c.opener], bundle.nodes[c.acceptor].pubkey);
    if (existing) continue;
    const r = await all[c.opener].call("open_channel", { pubkey: bundle.nodes[c.acceptor].pubkey, funding_amount: `0x${c.funding.toString(16)}`, public: true });
    say(`open ${c.name}`, r);
    // Funding transactions are built one at a time so two channels never try to spend the same cell.
    for (let i = 0; i < 120; i++) {
      await sleep(5000);
      const ch = await channelBetween(all[c.opener], bundle.nodes[c.acceptor].pubkey);
      if (ch?.channel_outpoint) break;
    }
  }
  save();
}

async function waitReady() {
  for (let i = 0; i < 180; i++) {
    const s = await balances().catch(() => null);
    if (s && Object.values(s).every((x) => x.state === "ChannelReady")) return s;
    await sleep(5000);
  }
  throw new Error("channels not ready");
}

async function sale(order: string, failBrand: boolean) {
  const brandShare = 9n * CKB;
  const price = 12n * CKB;
  const terms: SaleTerms = { v: 1, order, brand: "batch-brand", sku: "BATCH-CUP", qty: 1, unit: `0x${price.toString(16)}`, retail: `0x${price.toString(16)}`, retailer: bundle.nodes.store.pubkey, asset: "CKB" };
  const brandInv = await brand.newInvoice({ amount: brandShare, description: encodeTerms(terms), expirySeconds: 900 });
  const hash = brandInv.invoice.data.payment_hash as Hex;
  const storeInv = await store.newInvoice({
    amount: price,
    paymentHash: hash,
    description: JSON.stringify({ order, sku: terms.sku, qty: 1 }),
    expirySeconds: STORE_INVOICE_EXPIRY_S,
    finalExpiryDeltaMs: STORE_FINAL_EXPIRY_MS,
  });
  // The customer's wallet runs Tillshare's checks with its own node before paying.
  const verdict = verifyCheckout({
    brandInvoice: await cust.parseInvoice(brandInv.invoice_address),
    retailerInvoice: await cust.parseInvoice(storeInv.invoice_address),
    trustedBrands: [{ id: "batch-brand", name: "Batch brand", pubkey: bundle.nodes.brand.pubkey }],
    brandStatus: (await brand.getInvoice(hash)).status,
    now: Date.now(),
    minRetailerHoldMs: 160 * 60_000 + 4 * HOUR + SAFETY_MARGIN_MS,
  });
  if (!verdict.ok) throw new Error(`wallet refused ${order}: ${JSON.stringify(verdict.checks.filter((c) => !c.pass))}`);
  const rec: Record<string, unknown> = { order, outcome: "pending", payment_hash: hash, brand_share: brandShare, price, brand_invoice: brandInv.invoice_address, store_invoice: storeInv.invoice_address, wallet_checks: verdict.checks.map((c) => c.id) };
  const t0 = Date.now();
  await cust.sendPayment({ invoice: storeInv.invoice_address, tlcExpiryLimitMs: CUSTOMER_LOCK_CAP_MS });
  let held = null;
  for (let i = 0; i < 120 && !held; i++) {
    await sleep(250);
    held = (await channelBetween(store, bundle.nodes.customer.pubkey))?.pending_tlcs.find((t) => t.payment_hash === hash && "Inbound" in t.status);
  }
  if (!held) throw new Error(`${order}: customer payment never held`);
  rec.held_ms = Date.now() - t0;
  if (failBrand) {
    // The brand withdraws its authorization after the customer's payment is held; the store must not collect.
    await brand.cancelInvoice(hash);
    rec.brand_withdrew = true;
  }
  const limit = Math.min(Number(big(held.expiry)), Number(big(storeInv.invoice.data.timestamp)) + STORE_INVOICE_EXPIRY_S * 1000) - Date.now() - SAFETY_MARGIN_MS;
  await store.sendPayment({ invoice: brandInv.invoice_address, tlcExpiryLimitMs: limit }).catch((e) => (rec.send_error = (e as Error).message));
  let pay = null;
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    pay = await store.getPayment(hash).catch(() => null);
    if (pay && (pay.status === "Success" || pay.status === "Failed")) break;
  }
  rec.store_to_brand = { status: pay?.status, fee: pay ? big(pay.fee) : null };
  if (pay?.status === "Success" && pay.payment_preimage) {
    const pre = pay.payment_preimage as Hex;
    if (`0x${createHash("sha256").update(Buffer.from(pre.slice(2), "hex")).digest("hex")}` !== hash) throw new Error("preimage does not open the hash");
    rec.brand_paid_ms = Date.now() - t0;
    await store.settleInvoice(hash, pre);
    rec.preimage = pre;
  } else {
    await store.cancelInvoice(hash).catch((e) => (rec.cancel_error = (e as Error).message));
  }
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const c = await cust.getPayment(hash).catch(() => null);
    const tlc = (await channelBetween(store, bundle.nodes.customer.pubkey))?.pending_tlcs.find(
      (t) => t.payment_hash === hash && "Inbound" in t.status && (t.status as { Inbound: string }).Inbound !== "RemoveAckConfirmed",
    );
    if (c && (c.status === "Success" || c.status === "Failed") && !tlc) {
      rec.customer_payment = { status: c.status, fee: big(c.fee) };
      break;
    }
  }
  rec.store_invoice_status = (await store.getInvoice(hash)).status;
  rec.brand_invoice_status = (await brand.getInvoice(hash)).status;
  rec.outcome = rec.store_invoice_status === "Paid" && rec.brand_invoice_status === "Paid" ? "settled" : rec.store_invoice_status === "Cancelled" && (rec.customer_payment as { status?: string })?.status === "Failed" ? "refunded" : "unresolved";
  rec.total_ms = Date.now() - t0;
  say(`sale ${order}`, rec);
  return rec;
}

async function run() {
  bundle.opening = await waitReady();
  for (const c of PLAN) {
    const ch = await channelBetween(all[c.opener], bundle.nodes[c.acceptor].pubkey);
    const op = ch!.channel_outpoint as unknown as string;
    bundle.channels = bundle.channels ?? {};
    bundle.channels[c.name] = { opener: c.opener, acceptor: c.acceptor, funding_amount: c.funding, funding_tx: op.slice(0, 66), funding_index: Number(`0x${op.slice(66) || "0"}`), channel_id: ch!.channel_id };
  }
  say("opening balances", bundle.opening);
  bundle.sales = [await sale(`TS-BATCH-${Date.now().toString(36).toUpperCase()}`, false)];
  // The brand pays its supplier from those proceeds, routed through the store's node.
  const supInv = await supp.newInvoice({ amount: 5n * CKB, description: JSON.stringify({ po: "Materials", from: "Batch supplier" }), expirySeconds: 900 });
  const sh = supInv.invoice.data.payment_hash as Hex;
  await brand.sendPayment({ invoice: supInv.invoice_address });
  let p = null;
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    p = await brand.getPayment(sh).catch(() => null);
    if (p && (p.status === "Success" || p.status === "Failed")) break;
  }
  bundle.supplier_payment = { amount: 5n * CKB, invoice: supInv.invoice_address, payment_hash: sh, status: p?.status, fee: p ? big(p.fee) : null, preimage: p?.payment_preimage ?? null, supplier_invoice_status: (await supp.getInvoice(sh)).status };
  say("supplier payment", bundle.supplier_payment);
  bundle.failure = await sale(`TS-BATCH-FAIL-${Date.now().toString(36).toUpperCase()}`, true);
  await sleep(3000);
  bundle.before_close = await balances();
  say("balances before close", bundle.before_close);
  save();
}

async function close() {
  for (const c of PLAN) {
    const ch = bundle.channels[c.name];
    const live = await channelBetween(all[c.opener], bundle.nodes[c.acceptor].pubkey);
    if (live && live.state.state_name === "ChannelReady") {
      const r = await all[c.opener].call("shutdown_channel", { channel_id: ch.channel_id, close_script: bundle.nodes[c.opener].funding_lock, fee_rate: "0x3e8" });
      say(`shutdown ${c.name}`, r);
    }
  }
  for (let i = 0; i < 120; i++) {
    let done = true;
    for (const c of PLAN) {
      const ch = await channelBetween(all[c.opener], bundle.nodes[c.acceptor].pubkey, true);
      bundle.channels[c.name].state = ch?.state.state_name;
      bundle.channels[c.name].shutdown_tx = ch?.shutdown_transaction_hash ?? null;
      if (!ch?.shutdown_transaction_hash) done = false;
    }
    if (done) break;
    await sleep(5000);
  }
  save();
  say("closed", Object.fromEntries(Object.entries(bundle.channels).map(([k, v]: [string, any]) => [k, { state: v.state, shutdown_tx: v.shutdown_tx }])));
}

const phases = { open, run, close, status: async () => say("balances", await balances()) };
phases[phase]().catch((e) => {
  say("error", (e as Error).message);
  process.exit(1);
});
