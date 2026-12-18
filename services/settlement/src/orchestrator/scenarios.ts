import { randomUUID } from "node:crypto";
import { attrs, big, type FiberNode, type Hex } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { config, retailerFinalExpiryMs } from "../config.js";
import { getSale, type Sale, TERMINAL } from "../domain/sale.js";
import { listProducts } from "../domain/catalog.js";
import { db, logEvent, now } from "../store/db.js";
import type { CustomerWallet } from "../wallet/wallet.js";
import type { SettlementEngine } from "./engine.js";

export type ScenarioKind = "protected-sale" | "tampered-checkout" | "brand-fails-after-hold" | "brand-offline-continuity" | "brand-spends-proceeds" | "burst";
export const SCENARIOS: ScenarioKind[] = ["protected-sale", "tampered-checkout", "brand-fails-after-hold", "brand-offline-continuity", "brand-spends-proceeds", "burst"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Deps {
  engine: SettlementEngine;
  wallet: CustomerWallet;
  brands: Map<string, BrandAuthority>;
  hub: FiberNode;
  upstream: FiberNode;
}

let running: string | null = null;

export async function waitTerminal(id: string, timeoutMs = 60_000): Promise<Sale> {
  const end = now() + timeoutMs;
  while (now() < end) {
    const s = getSale(id)!;
    if (TERMINAL.includes(s.state)) return s;
    await sleep(200);
  }
  return getSale(id)!;
}

export function runningScenario() {
  return running;
}

export async function startScenario(kind: ScenarioKind, deps: Deps) {
  if (running) throw new Error("Another scenario is running; try again in a moment");
  const id = randomUUID();
  running = id;
  db.prepare("INSERT INTO scenario_runs (id, kind, status, started_at) VALUES (?, ?, 'running', ?)").run(id, kind, now());
  void (async () => {
    let result: unknown;
    let status = "passed";
    try {
      result = await RUNNERS[kind](deps);
      if ((result as { pass?: boolean }).pass === false) status = "failed";
    } catch (e) {
      status = "error";
      result = { error: (e as Error).message };
    } finally {
      db.prepare("UPDATE scenario_runs SET status = ?, finished_at = ?, result = ? WHERE id = ?").run(
        status,
        now(),
        JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
        id,
      );
      running = null;
    }
  })();
  return id;
}

async function sellAndPay(deps: Deps, sku: string) {
  const sale = await deps.engine.createCheckout(sku, 1, "scenario");
  const t0 = now();
  await deps.wallet.pay(sale.id, "scenario");
  const done = await waitTerminal(sale.id);
  return { sale: done, ms: now() - t0 };
}

async function hubChannelTo(deps: Deps, brand: BrandAuthority) {
  return (await deps.hub.listChannels(brand.pubkey)).find((c) => c.state.state_name === "ChannelReady");
}

async function setBrandOffline(deps: Deps, brand: BrandAuthority, offline: boolean) {
  brand.offline = offline;
  logEvent(null, offline ? "scenario.brand_offline" : "scenario.brand_online", { brand: brand.profile.id });
}

// Cuts the brand node off from the hub at the network level; the service's peer keeper redials it afterwards.
async function cutBrand(deps: Deps, brand: BrandAuthority) {
  await deps.hub.disconnectPeer(brand.pubkey).catch(() => undefined);
  await brand.node.disconnectPeer((await deps.hub.nodeInfo()).pubkey).catch(() => undefined);
  logEvent(null, "scenario.brand_disconnected", { brand: brand.profile.id });
}

async function restoreBrand(deps: Deps, brand: BrandAuthority) {
  const hubKey = (await deps.hub.nodeInfo()).pubkey;
  await brand.node.call("connect_peer", { address: config.hubP2pAddr, pubkey: hubKey }).catch(() => undefined);
  const cheapest = listProducts(brand.profile.id).reduce((a, b) => (a.brandShare < b.brandShare ? a : b));
  for (let i = 0; i < 120; i++) {
    const ok = await deps.engine.retailer
      .sendPayment({ targetPubkey: brand.pubkey, amount: cheapest.brandShare, keysend: true, dryRun: true })
      .then(() => true, () => false);
    if (ok) return true;
    await sleep(500);
  }
  return false;
}

const RUNNERS: Record<ScenarioKind, (d: Deps) => Promise<Record<string, unknown>>> = {
  async "protected-sale"(d) {
    const { sale, ms } = await sellAndPay(d, "HAL-CUP-01");
    return { pass: sale.state === "settled", hash: sale.payment_hash, state: sale.state, ms };
  },

  async "tampered-checkout"(d) {
    const retailer = d.engine.retailer;
    const brandA = d.brands.get("brand-a")!;
    const cases: Record<string, unknown>[] = [];
    const record = async (name: string, a: { brandInvoice: string; retailerInvoice: string }, cleanup: Hex[] = []) => {
      const v = await d.wallet.verifyArtifacts(a);
      for (const h of cleanup) await retailer.cancelInvoice(h).catch(() => undefined);
      cases.push({ case: name, refused: !v.ok, failed_checks: v.checks.filter((c) => !c.pass).map((c) => `${c.label}: ${c.detail}`) });
    };

    const genuine = await d.engine.createCheckout("HAL-CUP-01", 1, "scenario");
    const forged = await retailer.newInvoice({
      amount: BigInt(genuine.retail_amount),
      description: JSON.stringify({ order: genuine.order_id }),
      expirySeconds: 300,
      finalExpiryDeltaMs: retailerFinalExpiryMs,
    });
    await record("Store swaps in an invoice it holds the secret for", { brandInvoice: genuine.brand_invoice, retailerInvoice: forged.invoice_address }, [forged.invoice.data.payment_hash]);

    const auth = await brandA.authorize({ sku: "HAL-CUP-01", qty: 1, retailerPubkey: d.engine.retailerPubkey });
    const inflated = await retailer.newInvoice({
      amount: big(auth.terms.retail) * 3n,
      paymentHash: auth.paymentHash,
      description: JSON.stringify({ order: auth.terms.order, qty: 3 }),
      expirySeconds: 300,
      finalExpiryDeltaMs: retailerFinalExpiryMs,
    });
    await record("Store charges for 3 items on a 1-item authorization", { brandInvoice: auth.invoiceAddress, retailerInvoice: inflated.invoice_address }, [auth.paymentHash]);
    await brandA.withdraw(auth.paymentHash);

    const sold = db.prepare("SELECT brand_invoice, retailer_invoice FROM sales WHERE state = 'settled' ORDER BY updated_at DESC LIMIT 1").get() as
      | { brand_invoice: string; retailer_invoice: string }
      | undefined;
    if (sold) await record("Replay of a sale that already completed", { brandInvoice: sold.brand_invoice, retailerInvoice: sold.retailer_invoice });

    const impostor = await d.upstream.newInvoice({
      amount: BigInt(genuine.brand_amount),
      paymentHash: genuine.payment_hash,
      description: attrs(await d.wallet.node.parseInvoice(genuine.brand_invoice)).description ?? "",
      expirySeconds: 300,
      finalExpiryDeltaMs: config.brandFinalExpiryMs,
    });
    await record("Authorization signed by a key that is not the brand", { brandInvoice: impostor.invoice_address, retailerInvoice: genuine.retailer_invoice });
    await d.upstream.cancelInvoice(impostor.invoice.data.payment_hash).catch(() => undefined);

    const tamperedText = genuine.brand_invoice.slice(0, 40) + (genuine.brand_invoice[40] === "q" ? "p" : "q") + genuine.brand_invoice.slice(41);
    await record("Authorization text edited after signing", { brandInvoice: tamperedText, retailerInvoice: genuine.retailer_invoice });

    const paid = await d.wallet.pay(genuine.id, "scenario").catch((e: Error) => ({ error: e.message }));
    const after = await waitTerminal(genuine.id);
    cases.push({ case: "Genuine checkout, same session", refused: false, state: after.state, hash: genuine.payment_hash, paid: !("error" in (paid as object)) });
    return { pass: cases.slice(0, -1).every((c) => c.refused) && after.state === "settled", cases };
  },

  async "brand-fails-after-hold"(d) {
    const brand = d.brands.get("brand-b")!;
    // Uses a scenario-only item priced above every real one: fnn remembers a failed amount on the route,
    // so real products, all cheaper, keep routing afterwards.
    const sale = await d.engine.createCheckout("MAR-OUTAGE-TEST", 1, "scenario");
    const review = await d.wallet.review(sale.id);
    if (!review.payable) return { pass: false, reason: "precheck failed before the outage", review };
    const before = await d.wallet.refresh(sale.payment_hash);
    // The brand drops off the network after the customer's wallet has committed: the store must refund, never collect.
    await cutBrand(d, brand);
    {
      await d.wallet.node.sendPayment({ invoice: sale.retailer_invoice, tlcExpiryLimitMs: config.customerLockCapMs });
      db.prepare("INSERT OR IGNORE INTO wallet_payments (payment_hash, sale_id, status, client, created_at, updated_at) VALUES (?, ?, 'Inflight', 'scenario', ?, ?)").run(
        sale.payment_hash, sale.id, now(), now(),
      );
      // "refunded" waits until the store's node no longer lists the held payment, which can take over a minute here.
      const done = await waitTerminal(sale.id, 180_000);
      await sleep(1500);
      const customer = await d.wallet.refresh(sale.payment_hash);
      const restored = await restoreBrand(d, brand);
      const release_verified_ms = done.state === "refunded" ? done.updated_at - sale.created_at : null;
      return { restored, pass: done.state === "refunded" && customer?.status === "Failed", hash: sale.payment_hash, state: done.state, failure: done.failure, customer: customer?.status, before: before?.status ?? null, release_verified_ms };
    }
  },

  async "brand-offline-continuity"(d) {
    const brandB = d.brands.get("brand-b")!;
    await setBrandOffline(d, brandB, true);
    try {
      const blocked = await d.engine.createCheckout("MAR-TOT-01", 1, "scenario").catch((e: Error) => ({ error: e.message }));
      const meanwhile = await sellAndPay(d, "HAL-BWL-02");
      return {
        pass: "error" in blocked && meanwhile.sale.state === "settled",
        offline_brand: "error" in blocked ? { refused_before_payment: blocked.error } : { unexpected: "checkout created" },
        other_brand: { hash: meanwhile.sale.payment_hash, state: meanwhile.sale.state, ms: meanwhile.ms },
      };
    } finally {
      await setBrandOffline(d, brandB, false);
    }
  },

  async "brand-spends-proceeds"(d) {
    const brand = d.brands.get("brand-a")!;
    const before = await brand.earnings();
    const amount = before.spendable / 4n;
    if (amount <= 0n) return { pass: false, reason: "brand has no earned proceeds yet" };
    const inv = await d.upstream.newInvoice({ amount, description: JSON.stringify({ po: "Clay restock", from: "Sparrow Clay Works" }), expirySeconds: 600 });
    const hash = inv.invoice.data.payment_hash;
    const t = now();
    db.prepare("INSERT INTO upstream_payments (payment_hash, brand_id, amount, note, status, before_receivable, created_at, updated_at) VALUES (?, ?, ?, ?, 'Created', ?, ?, ?)").run(
      hash, brand.profile.id, amount.toString(), "Clay restock", before.receivable.toString(), t, t,
    );
    await brand.node.sendPayment({ invoice: inv.invoice_address });
    let p = await brand.node.getPayment(hash);
    for (let i = 0; i < 100 && (p.status === "Created" || p.status === "Inflight"); i++) {
      await sleep(200);
      p = await brand.node.getPayment(hash);
    }
    let after = await brand.earnings();
    for (let i = 0; i < 25 && p.status === "Success" && after.spendable === before.spendable; i++) {
      await sleep(200);
      after = await brand.earnings();
    }
    db.prepare("UPDATE upstream_payments SET status = ?, fee = ?, after_receivable = ?, updated_at = ? WHERE payment_hash = ?").run(
      p.status, big(p.fee).toString(), after.receivable.toString(), now(), hash,
    );
    return {
      pass: p.status === "Success" && after.receivable > before.receivable,
      hash,
      amount: amount.toString(),
      fee: big(p.fee).toString(),
      spendable_before: before.spendable.toString(),
      spendable_after: after.spendable.toString(),
      receivable_before: before.receivable.toString(),
      receivable_after: after.receivable.toString(),
    };
  },

  async burst(d) {
    const skus = ["HAL-CUP-01", "MAR-TOT-01", "HAL-CUP-01", "MAR-TOT-01", "HAL-CUP-01"];
    const t0 = now();
    const sales = await Promise.all(skus.map((s) => d.engine.createCheckout(s, 1, "scenario")));
    const refused: Record<string, string> = {};
    await Promise.all(sales.map((s) => d.wallet.pay(s.id, "scenario").catch((e: Error) => (refused[s.payment_hash] = e.message))));
    const done = await Promise.all(sales.filter((s) => !refused[s.payment_hash]).map((s) => waitTerminal(s.id)));
    return {
      pass: done.length === sales.length && done.every((s) => s.state === "settled"),
      refused_before_payment: refused,
      settled: done.filter((s) => s.state === "settled").length,
      total: done.length,
      ms: now() - t0,
      hashes: done.map((s) => s.payment_hash),
    };
  },
};
