import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { config, nodes, type Role } from "../config.js";
import { big, fundingTx, type Hex } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { BRANDS, PRODUCTS, RETAILER, UPSTREAM, productBySku } from "../domain/catalog.js";
import { getSale, getSaleByHash, listSales, saleEvents, TERMINAL } from "../domain/sale.js";
import { storeCapacity } from "../orchestrator/liquidity.js";
import type { SettlementEngine } from "../orchestrator/engine.js";
import { runningScenario, SCENARIOS, startScenario, type ScenarioKind } from "../orchestrator/scenarios.js";
import { db, kvGet, kvSet, now } from "../store/db.js";
import type { CustomerWallet } from "../wallet/wallet.js";
import { allow, issueSession, readSession, type WorkspaceRole } from "../lib/guard.js";
import { proofFor } from "./proof.js";

interface Deps {
  engine: SettlementEngine;
  wallet: CustomerWallet;
  brands: Map<string, BrandAuthority>;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const ip = (c: Context) => c.req.header("fly-client-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
const pct = (xs: number[], p: number) => (xs.length ? xs.sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : null);

function publicSale(id: string) {
  const s = getSale(id);
  if (!s) return null;
  const p = productBySku(s.sku)!;
  const brand = BRANDS.find((b) => b.id === s.brand_id)!;
  const wallet = db.prepare("SELECT status, fee, created_at, updated_at FROM wallet_payments WHERE sale_id = ?").get(id) ?? null;
  return {
    id: s.id,
    order: s.order_id,
    state: s.state,
    terminal: TERMINAL.includes(s.state),
    product: { sku: p.sku, title: p.title, detail: p.detail, image: p.image },
    brand: { id: brand.id, name: brand.name },
    store: RETAILER,
    qty: s.qty,
    retail_amount: s.retail_amount,
    brand_amount: s.brand_amount,
    payment_hash: s.payment_hash,
    failure: s.failure,
    created_at: s.created_at,
    expires_at: s.created_at + config.checkoutTtlSeconds * 1000,
    artifacts: { brand_invoice: s.brand_invoice, retailer_invoice: s.retailer_invoice },
    wallet_payment: wallet,
    timeline: saleEvents(id).map((e) => ({ at: e.at, type: e.type })),
  };
}

export function buildApi(d: Deps) {
  const app = new Hono();
  app.use("/api/*", cors({ origin: config.corsOrigins.includes("*") ? "*" : config.corsOrigins, allowHeaders: ["content-type", "x-tillshare-session", "x-admin-token"] }));
  app.onError((e, c) => {
    if (e instanceof z.ZodError) return c.json({ error: "That request is not valid. Check the item and quantity (1 to 3)." }, 400);
    return c.json({ error: e.message.replace(/^[a-z-]+\.[a-z_]+: /, "") }, 400);
  });

  const role = (c: Context): WorkspaceRole | null => readSession(c.req.header("x-tillshare-session"));
  const isAdmin = (c: Context) => !!config.adminToken && c.req.header("x-admin-token") === config.adminToken;
  const limited = (c: Context, key: string, max: number, windowMs: number) =>
    isAdmin(c) || allow(`${key}:${ip(c)}`, max, windowMs) ? null : c.json({ error: "Too many requests from this address; please wait a moment." }, 429);

  app.get("/api/health", (c) => c.json({ ok: true, network: config.network, scenario: runningScenario() }));

  app.get("/api/catalog", (c) =>
    c.json(
      json({
        network: config.network,
        store: { ...RETAILER, pubkey: d.engine.retailerPubkey },
        upstream: UPSTREAM,
        brands: BRANDS.map((b) => ({ ...b, pubkey: d.brands.get(b.id)!.pubkey, offline: d.brands.get(b.id)!.offline })),
        products: PRODUCTS.filter((p) => !p.scenarioOnly).map((p) => ({ ...p, available: d.brands.get(p.brandId)!.available(p.sku) })),
      }),
    ),
  );

  app.post("/api/session", async (c) => {
    const { role: r } = z.object({ role: z.enum(["retailer", "brand-a", "brand-b"]) }).parse(await c.req.json());
    return c.json({ token: issueSession(r), role: r });
  });

  app.post("/api/checkouts", async (c) => {
    const busy = limited(c, "checkout", 12, 60_000) ?? (isAdmin(c) || allow("checkout:global", 600, 3_600_000) ? null : c.json({ error: "The live demo is at its hourly checkout limit." }, 429));
    if (busy) return busy;
    const body = z.object({ sku: z.string(), qty: z.number().int().min(1).max(3).default(1) }).parse(await c.req.json());
    if (productBySku(body.sku)?.scenarioOnly) return c.json({ error: "This item is reserved for the outage scenario" }, 400);
    const sale = await d.engine.createCheckout(body.sku, body.qty);
    return c.json(publicSale(sale.id));
  });

  app.get("/api/checkouts/:id", async (c) => {
    const s = getSale(c.req.param("id"));
    if (!s) return c.json({ error: "Unknown checkout" }, 404);
    if (db.prepare("SELECT 1 FROM wallet_payments WHERE sale_id = ? AND status IN ('Created','Inflight')").get(s.id)) await d.wallet.refresh(s.payment_hash);
    return c.json(json(publicSale(s.id)));
  });

  app.post("/api/checkouts/:id/review", async (c) => {
    const busy = limited(c, "review", 30, 60_000);
    if (busy) return busy;
    return c.json(json(await d.wallet.review(c.req.param("id"))));
  });

  app.post("/api/checkouts/:id/pay", async (c) => {
    const busy = limited(c, "pay", 6, 60_000) ?? (allow("pay:global", 240, 3_600_000) ? null : c.json({ error: "The live demo is at its hourly payment limit." }, 429));
    if (busy) return busy;
    await d.wallet.pay(c.req.param("id"), ip(c));
    return c.json(json(publicSale(c.req.param("id"))));
  });

  app.get("/api/proof/:hash", async (c) => {
    const p = await proofFor(c.req.param("hash") as Hex, { verifier: nodes.upstream, retailer: d.engine.retailer, wallet: d.wallet, brands: d.brands });
    return p ? c.json(json(p)) : c.json({ error: "Unknown sale" }, 404);
  });

  app.get("/api/sales", (c) =>
    c.json(json(listSales(Number(c.req.query("limit") ?? 50)).map((s) => ({ ...publicSale(s.id), timeline: undefined, artifacts: undefined })))),
  );

  app.get("/api/metrics", async (c) => c.json(json(await metrics(d))));
  app.get("/api/network", async (c) => c.json(json(await network(d))));

  app.get("/api/scenarios", (c) => {
    const rows = db.prepare("SELECT * FROM scenario_runs ORDER BY started_at DESC LIMIT 40").all() as { result: string | null }[];
    return c.json({ running: runningScenario(), runs: rows.map((r) => ({ ...r, result: r.result ? JSON.parse(r.result) : null })) });
  });

  app.post("/api/scenarios/:kind", async (c) => {
    const kind = c.req.param("kind") as ScenarioKind;
    if (!SCENARIOS.includes(kind)) return c.json({ error: "Unknown scenario" }, 404);
    const busy = limited(c, "scenario", 4, 120_000);
    if (busy) return busy;
    const id = await startScenario(kind, { ...d, hub: nodes.hub, upstream: nodes.upstream });
    return c.json({ id });
  });

  app.get("/api/retailer/overview", async (c) => {
    const cap = await storeCapacity(d.engine.retailer, d.engine.hubPubkey);
    const sales = listSales(200);
    const settled = sales.filter((s) => s.state === "settled");
    const margin = settled.reduce((a, s) => a + BigInt(s.retail_amount) - BigInt(s.brand_amount), 0n);
    const open = sales.filter((s) => !TERMINAL.includes(s.state));
    const perBrand = BRANDS.map((b) => {
      const mine = settled.filter((s) => s.brand_id === b.id);
      return {
        id: b.id,
        name: b.name,
        offline: d.brands.get(b.id)!.offline,
        sold: mine.reduce((a, s) => a + s.qty, 0),
        paid_to_brand: mine.reduce((a, s) => a + BigInt(s.brand_amount), 0n),
        products: d.brands.get(b.id)!.products(),
      };
    });
    return c.json(
      json({
        store: { ...RETAILER, pubkey: d.engine.retailerPubkey },
        capacity: { outbound: cap.outbound, inbound: cap.inbound, in_flight_out: cap.inFlightOut, in_flight_in: cap.inFlightIn, reserved: cap.reserved },
        margin_earned: margin,
        settled: settled.length,
        open: open.map((s) => publicSale(s.id)),
        brands: perBrand,
      }),
    );
  });

  app.post("/api/retailer/sales/:id/reconcile", async (c) => {
    if (role(c) !== "retailer") return c.json({ error: "Open the store workspace first" }, 401);
    await d.engine.advance(c.req.param("id"));
    return c.json(json(publicSale(c.req.param("id"))));
  });

  app.get("/api/brands/:id/overview", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand) return c.json({ error: "Unknown brand" }, 404);
    const earnings = await brand.earnings().catch(() => null);
    const upstream = db.prepare("SELECT * FROM upstream_payments WHERE brand_id = ? ORDER BY created_at DESC LIMIT 20").all(brand.profile.id);
    // Refresh unsettled rows from the brand's own node so the workspace reflects node truth.
    const stale = brand.sales().filter((s) => s.status === "Open" || s.status === "Received").slice(0, 25);
    await Promise.all(stale.map((s) => brand.status(s.payment_hash as Hex).catch(() => null)));
    const sales = brand.sales().map((s) => ({ ...s, sale: getSaleByHash(s.payment_hash)?.state ?? null }));
    return c.json(json({ profile: brand.profile, pubkey: brand.pubkey, offline: brand.offline, earnings, products: brand.products(), sales, upstream }));
  });

  app.post("/api/brands/:id/upstream-invoice", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand || role(c) !== brand.profile.id) return c.json({ error: "Open this brand's workspace first" }, 401);
    const busy = limited(c, "upstream", 6, 60_000);
    if (busy) return busy;
    const { amount, note } = z.object({ amount: z.number().positive().max(500), note: z.string().min(2).max(60) }).parse(await c.req.json());
    const inv = await nodes.upstream.newInvoice({
      amount: BigInt(Math.round(amount * 1e8)),
      description: JSON.stringify({ po: note, from: UPSTREAM.name, to: brand.profile.name }),
      expirySeconds: 900,
    });
    return c.json({ invoice: inv.invoice_address, payment_hash: inv.invoice.data.payment_hash, amount: big(inv.invoice.amount).toString(), note });
  });

  app.post("/api/brands/:id/pay-upstream", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand || role(c) !== brand.profile.id) return c.json({ error: "Open this brand's workspace first" }, 401);
    const busy = limited(c, "pay-upstream", 4, 60_000);
    if (busy) return busy;
    const { invoice, note } = z.object({ invoice: z.string().min(20), note: z.string().max(60).default("Supplier invoice") }).parse(await c.req.json());
    const parsed = await brand.node.parseInvoice(invoice);
    const upstreamKey = (await nodes.upstream.nodeInfo()).pubkey;
    const payee = Object.assign({}, ...parsed.data.attrs).payee_public_key;
    if (payee !== upstreamKey) return c.json({ error: "Only invoices from the brand's registered supplier can be paid in the demo" }, 400);
    const amount = big(parsed.amount);
    const before = await brand.earnings();
    if (before.spendable < amount) return c.json({ error: "Not enough earned proceeds for this invoice" }, 400);
    const hash = parsed.data.payment_hash;
    db.prepare(
      "INSERT OR IGNORE INTO upstream_payments (payment_hash, brand_id, amount, note, status, before_receivable, created_at, updated_at) VALUES (?, ?, ?, ?, 'Created', ?, ?, ?)",
    ).run(hash, brand.profile.id, amount.toString(), note, before.receivable.toString(), now(), now());
    await brand.node.sendPayment({ invoice });
    let p = await brand.node.getPayment(hash);
    for (let i = 0; i < 60 && (p.status === "Created" || p.status === "Inflight"); i++) {
      await new Promise((r) => setTimeout(r, 250));
      p = await brand.node.getPayment(hash);
    }
    const after = await brand.earnings();
    db.prepare("UPDATE upstream_payments SET status = ?, fee = ?, after_receivable = ?, updated_at = ? WHERE payment_hash = ?").run(
      p.status, big(p.fee).toString(), after.receivable.toString(), now(), hash,
    );
    return c.json(json({ status: p.status, fee: big(p.fee), before, after, payment_hash: hash }));
  });

  app.post("/api/brands/:id/authorizations/:hash/withdraw", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand || role(c) !== brand.profile.id) return c.json({ error: "Open this brand's workspace first" }, 401);
    await brand.withdraw(c.req.param("hash") as Hex);
    return c.json({ ok: true });
  });

  return app;
}

async function metrics(d: Deps) {
  const sales = db.prepare("SELECT id, state, retail_amount, brand_amount, created_at FROM sales").all() as {
    id: string; state: string; retail_amount: string; brand_amount: string; created_at: number;
  }[];
  const byState: Record<string, number> = {};
  for (const s of sales) byState[s.state] = (byState[s.state] ?? 0) + 1;
  const ev = db.prepare("SELECT sale_id, type, at, data FROM events WHERE type IN ('held', 'brand_paid', 'settled')").all() as {
    sale_id: string; type: string; at: number; data: string;
  }[];
  const t: Record<string, Record<string, number>> = {};
  const brandFees: bigint[] = [];
  for (const e of ev) {
    (t[e.sale_id] ??= {})[e.type] = e.at;
    if (e.type === "brand_paid") brandFees.push(BigInt((JSON.parse(e.data) as { brand_fee?: string }).brand_fee ?? "0"));
  }
  const holdToSettle = Object.values(t).filter((x) => x.held && x.settled).map((x) => x.settled! - x.held!);
  const settled = sales.filter((s) => s.state === "settled");
  const payouts = settled.reduce((a, s) => a + BigInt(s.brand_amount), 0n);
  const volume = settled.reduce((a, s) => a + BigInt(s.retail_amount), 0n);
  const customerFees = (db.prepare("SELECT fee FROM wallet_payments WHERE status = 'Success'").all() as { fee: string | null }[]).reduce(
    (a, r) => a + big(r.fee), 0n,
  );
  const cap = await storeCapacity(d.engine.retailer, d.engine.hubPubkey).catch(() => null);
  if (!kvGet("store_committed") && cap && cap.channels.length && settled.length === 0) kvSet("store_committed", cap.outbound.toString());
  const committed = BigInt(kvGet("store_committed") ?? "0");
  return {
    counts: byState,
    settled: settled.length,
    volume,
    brand_payouts: payouts,
    store_committed: committed,
    turnover: committed > 0n ? Number((payouts * 1000n) / committed) / 1000 : null,
    max_concurrent_brand_legs: Number(kvGet("max_concurrent") ?? 0),
    latency_ms: { hold_to_settle_p50: pct(holdToSettle, 50), hold_to_settle_p95: pct(holdToSettle, 95), samples: holdToSettle.length },
    fees: { customer_total: customerFees, store_to_brand_total: brandFees.reduce((a, b) => a + b, 0n) },
    capacity: cap && { outbound: cap.outbound, inbound: cap.inbound },
    as_of: now(),
  };
}

async function network(d: Deps) {
  const roles: Role[] = ["hub", "retailer", "brand-a", "brand-b", "upstream", "wallet"];
  const out = await Promise.all(
    roles.map(async (r) => {
      try {
        const info = await nodes[r].nodeInfo();
        const chans = await nodes[r].listChannels();
        return {
          role: r,
          pubkey: info.pubkey,
          version: info.version,
          commit: info.commit_hash,
          channels: chans.map((c) => ({
            peer: c.pubkey,
            state: c.state.state_name,
            enabled: c.enabled,
            local: big(c.local_balance),
            remote: big(c.remote_balance),
            funding_tx: fundingTx(c),
            explorer: fundingTx(c) && config.explorer ? `${config.explorer}/transaction/${fundingTx(c)}` : null,
          })),
        };
      } catch (e) {
        return { role: r, error: (e as Error).message };
      }
    }),
  );
  return { network: config.network, explorer: config.explorer, nodes: out, brands_offline: [...d.brands.values()].filter((b) => b.offline).map((b) => b.profile.id) };
}
