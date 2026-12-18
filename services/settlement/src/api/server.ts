import { randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { config, nodes, type Role } from "../config.js";
import { big, fundingTx, type Hex } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import {
  type BrandProfile,
  brandById,
  listBrands,
  listProducts,
  productBySku,
  relationshipsFor,
  RETAILER,
  UPSTREAM,
} from "../domain/catalog.js";
import { getSale, getSaleByHash, listSales, saleEvents, searchSales, TERMINAL, type SaleState } from "../domain/sale.js";
import { storeCapacity } from "../orchestrator/liquidity.js";
import type { SettlementEngine } from "../orchestrator/engine.js";
import { ledgerChecks, ledgerRows, ledgerTotals } from "../orchestrator/ledger.js";
import { runningScenario, SCENARIOS, startScenario, type ScenarioKind } from "../orchestrator/scenarios.js";
import type { StewardRun } from "../orchestrator/steward.js";
import { db, kvGet, logEvent, now } from "../store/db.js";
import type { CustomerWallet } from "../wallet/wallet.js";
import { allow, issueSession, readSession, type WorkspaceRole } from "../lib/guard.js";
import { proofFor } from "./proof.js";

interface Deps {
  engine: SettlementEngine;
  wallet: CustomerWallet;
  brands: Map<string, BrandAuthority>;
  steward: () => { run: (trigger: string, force?: boolean) => Promise<StewardRun | null>; last: () => StewardRun | null } | null;
  makeBrand: (b: BrandProfile) => BrandAuthority;
}

// Scenarios that briefly change shared state (a brand offline, a burst of sales) are run by the operator;
// visitors see their recorded evidence. Visitors may run the ones that cannot disturb anyone else.
const PUBLIC_SCENARIOS: ScenarioKind[] = ["protected-sale", "tampered-checkout", "brand-spends-proceeds"];
const IMAGES = ["/products/cup.jpg", "/products/bowl.jpg", "/products/tote.jpg", "/products/throw.jpg"];

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const ip = (c: Context) => c.req.header("fly-client-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]! : null);
const ckbToShannons = (n: number) => BigInt(Math.round(n * 1e8));

function publicSale(id: string) {
  const s = getSale(id);
  if (!s) return null;
  const p = productBySku(s.sku)!;
  const brand = brandById(s.brand_id)!;
  const wallet = db.prepare("SELECT status, fee, created_at, updated_at FROM wallet_payments WHERE sale_id = ?").get(id) ?? null;
  const ledger = db.prepare("SELECT * FROM ledger WHERE sale_id = ?").get(id) ?? null;
  return {
    id: s.id,
    order: s.order_id,
    state: s.state,
    terminal: TERMINAL.includes(s.state),
    product: { sku: p.sku, title: p.title, detail: p.detail, image: p.image },
    brand: { id: brand.id, name: brand.name, kind: brand.kind },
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
    ledger,
    timeline: saleEvents(id).map((e) => ({ at: e.at, type: e.type })),
  };
}

function csv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]!);
  const cell = (v: unknown) => {
    const t = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

const statementRow = (r: Record<string, string | number | null>) => ({
  date: new Date(Number(r.created_at)).toISOString(),
  order: r.order_id,
  sku: r.sku,
  qty: r.qty,
  sale_ckb: Number(r.invoice_amount) / 1e8,
  brand_received_ckb: Number(r.brand_receipt) / 1e8,
  store_gross_margin_ckb: Number(r.gross_margin) / 1e8,
  store_routing_fee_ckb: Number(r.store_fee) / 1e8,
  store_net_margin_ckb: Number(r.net_margin) / 1e8,
  payment_hash: r.payment_hash,
  brand_node_status: r.brand_node_status,
});

export function buildApi(d: Deps) {
  const app = new Hono();
  app.use(
    "/api/*",
    cors({
      origin: config.corsOrigins.includes("*") ? "*" : config.corsOrigins,
      allowHeaders: ["content-type", "x-tillshare-session", "x-admin-token", "x-checkout-token", "x-pilot-sessions"],
    }),
  );
  app.onError((e, c) => {
    if (e instanceof z.ZodError) return c.json({ error: "That request is not valid. Check the fields and try again." }, 400);
    return c.json({ error: e.message.replace(/^[a-z-]+\.[a-z_]+: /, "") }, 400);
  });

  const role = (c: Context): WorkspaceRole | null => readSession(c.req.header("x-tillshare-session"));
  const isAdmin = (c: Context) => !!config.adminToken && c.req.header("x-admin-token") === config.adminToken;
  const limited = (c: Context, key: string, max: number, windowMs: number) =>
    isAdmin(c) || allow(`${key}:${ip(c)}`, max, windowMs) ? null : c.json({ error: "Too many requests from this address; please wait a moment." }, 429);
  const pilotRoles = (c: Context) =>
    (c.req.header("x-pilot-sessions") ?? "")
      .split(",")
      .map((t) => readSession(t.trim()))
      .filter((r): r is `pilot:${string}` => !!r && r.startsWith("pilot:"))
      .map((r) => r.slice(6));
  const ownsBrand = (c: Context, brandId: string) => {
    const r = role(c);
    return isAdmin(c) || r === brandId || r === `pilot:${brandId}` || pilotRoles(c).includes(brandId);
  };

  const ALL_STATES: SaleState[] = ["awaiting_payment", "held", "paying_brand", "brand_paid", "settled", "refunding", "refunded", "expired", "blocked", "missed"];
  const saleQuery = (c: Context) => {
    const f = z
      .object({
        q: z.string().max(60).optional(),
        status: z.string().max(200).optional(),
        page: z.coerce.number().int().min(1).max(100_000).default(1),
        size: z.coerce.number().int().refine((n) => [10, 20, 50].includes(n)).default(10),
        order: z.enum(["newest", "oldest"]).default("newest"),
      })
      .parse(c.req.query());
    const states = f.status ? f.status.split(",").filter((x): x is SaleState => ALL_STATES.includes(x as SaleState)) : undefined;
    return { q: f.q, states, page: f.page, size: f.size, order: f.order };
  };
  const salePage = (brandIds: string[], f: ReturnType<typeof saleQuery>) => {
    const { rows, total } = searchSales({ brandIds, ...f });
    const nodeStatus = db.prepare("SELECT status FROM brand_authorizations WHERE payment_hash = ?");
    return {
      total,
      page: f.page,
      size: f.size,
      rows: rows.map((s) => ({
        ...publicSale(s.id),
        timeline: undefined,
        artifacts: undefined,
        channel: s.channel,
        brand_node_status: (nodeStatus.get(s.payment_hash) as { status: string } | undefined)?.status ?? null,
      })),
    };
  };

  app.get("/api/health", (c) => c.json({ ok: true, network: config.network, scenario: runningScenario() }));

  app.get("/api/catalog", (c) => {
    const demo = listBrands("demo");
    return c.json(
      json({
        network: config.network,
        store: { ...RETAILER, pubkey: d.engine.retailerPubkey },
        upstream: UPSTREAM,
        brands: demo.map((b) => ({ ...b, pubkey: d.brands.get(b.id)!.pubkey, offline: d.brands.get(b.id)!.offline })),
        products: demo.flatMap((b) => listProducts(b.id)).map((p) => ({ ...p, available: d.brands.get(p.brandId)!.available(p.sku) })),
      }),
    );
  });

  app.post("/api/session", async (c) => {
    const { role: r } = z.object({ role: z.enum(["retailer", "brand-a", "brand-b"]) }).parse(await c.req.json());
    return c.json({ token: issueSession(r), role: r });
  });

  app.post("/api/checkouts", async (c) => {
    const busy = limited(c, "checkout", 12, 60_000) ?? (isAdmin(c) || allow("checkout:global", 600, 3_600_000) ? null : c.json({ error: "The live demo is at its hourly checkout limit." }, 429));
    if (busy) return busy;
    const body = z.object({ sku: z.string(), qty: z.number().int().min(1).max(3).default(1) }).parse(await c.req.json());
    const product = productBySku(body.sku);
    if (!product) return c.json({ error: "Unknown product" }, 404);
    if (product.scenarioOnly) return c.json({ error: "This item is reserved for the outage scenario" }, 400);
    if (brandById(product.brandId)?.kind === "pilot" && !ownsBrand(c, product.brandId) && role(c) !== "retailer") {
      return c.json({ error: "Pilot products can only be sold by their brand's pilot workspace or the store" }, 403);
    }
    const sale = await d.engine.createCheckout(body.sku, body.qty);
    return c.json({ ...json(publicSale(sale.id)), access_token: sale.access_token });
  });

  app.get("/api/checkouts/:id", async (c) => {
    const s = getSale(c.req.param("id"));
    if (!s) return c.json({ error: "Unknown checkout" }, 404);
    if (db.prepare("SELECT 1 FROM wallet_payments WHERE sale_id = ? AND status IN ('Created','Inflight')").get(s.id)) await d.wallet.refresh(s.payment_hash);
    return c.json(json(publicSale(s.id)));
  });

  // Everything an external wallet needs to check the sale itself before paying.
  app.get("/api/checkouts/:id/verify-kit", async (c) => {
    const s = getSale(c.req.param("id"));
    if (!s) return c.json({ error: "Unknown checkout" }, 404);
    const brand = d.brands.get(s.brand_id)!;
    return c.json({
      order: s.order_id,
      payment_hash: s.payment_hash,
      brand: { id: brand.profile.id, name: brand.profile.name, pubkey: brand.pubkey },
      store_pubkey: d.engine.retailerPubkey,
      brand_authorization: s.brand_invoice,
      store_invoice: s.retailer_invoice,
      check: [
        "parse_invoice both strings with your own Fiber node; both signatures must verify",
        "brand_authorization payee_public_key must equal the brand key above, published by the brand",
        "both invoices must carry the same payment_hash",
        "the signed terms (description) must name this store's key as retailer and match the price and quantity",
        "pay store_invoice only; the store can collect only after the brand_authorization is paid",
      ],
    });
  });

  app.post("/api/checkouts/:id/review", async (c) => {
    const busy = limited(c, "review", 30, 60_000);
    if (busy) return busy;
    return c.json(json(await d.wallet.review(c.req.param("id"))));
  });

  app.post("/api/checkouts/:id/pay", async (c) => {
    const busy = limited(c, "pay", 6, 60_000) ?? (allow("pay:global", 240, 3_600_000) ? null : c.json({ error: "The live demo is at its hourly payment limit." }, 429));
    if (busy) return busy;
    const s = getSale(c.req.param("id"));
    if (!s) return c.json({ error: "Unknown checkout" }, 404);
    const token = c.req.header("x-checkout-token");
    if ((token || config.requireCheckoutToken) && token !== s.access_token && !isAdmin(c)) {
      return c.json({ error: "Only the device that opened this checkout can pay it" }, 403);
    }
    await d.wallet.pay(s.id, ip(c));
    return c.json(json(publicSale(s.id)));
  });

  app.get("/api/proof/:hash", async (c) => {
    const p = await proofFor(c.req.param("hash") as Hex, { verifier: nodes.upstream, retailer: d.engine.retailer, wallet: d.wallet, brands: d.brands });
    return p ? c.json(json(p)) : c.json({ error: "Unknown sale" }, 404);
  });

  app.get("/api/sales", (c) => {
    const visible = new Set([...listBrands("demo").map((b) => b.id), ...pilotRoles(c)]);
    return c.json(
      json(
        listSales(Number(c.req.query("limit") ?? 50))
          .filter((s) => visible.has(s.brand_id))
          .map((s) => ({ ...publicSale(s.id), timeline: undefined, artifacts: undefined })),
      ),
    );
  });

  app.get("/api/ledger", (c) => c.json(json({ totals: ledgerTotals(), rows: ledgerRows().filter((r) => brandById(String(r.brand_id))?.kind === "demo").slice(0, 200) })));
  app.get("/api/metrics", async (c) => c.json(json(await metrics(d))));
  app.get("/api/network", async (c) => c.json(json(await network(d))));
  app.get("/api/steward", (c) => c.json(json({ last: d.steward()?.last() ?? null, floor_ckb: Number(config.stewardFloor / 100_000_000n) })));

  app.post("/api/admin/steward/run", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "Operator only" }, 401);
    const r = await d.steward()?.run("operator", true);
    return c.json(json(r ?? { skipped: true }));
  });

  app.get("/api/scenarios", (c) => {
    const rows = db.prepare("SELECT * FROM scenario_runs ORDER BY started_at DESC LIMIT 60").all() as { result: string | null }[];
    return c.json({ running: runningScenario(), public: PUBLIC_SCENARIOS, runs: rows.map((r) => ({ ...r, result: r.result ? JSON.parse(r.result) : null })) });
  });

  app.post("/api/scenarios/:kind", async (c) => {
    const kind = c.req.param("kind") as ScenarioKind;
    if (!SCENARIOS.includes(kind)) return c.json({ error: "Unknown scenario" }, 404);
    if (!PUBLIC_SCENARIOS.includes(kind) && !isAdmin(c)) {
      return c.json({ error: "This scenario briefly takes a brand offline, so only the operator runs it. Its latest evidence is shown." }, 403);
    }
    const busy = limited(c, "scenario", 4, 120_000);
    if (busy) return busy;
    const id = await startScenario(kind, { ...d, hub: nodes.hub, upstream: nodes.upstream });
    return c.json({ id });
  });

  // ---- store workspace
  app.get("/api/retailer/overview", async (c) => {
    const cap = await storeCapacity(d.engine.retailer, d.engine.hubPubkey);
    const mine = new Set(pilotRoles(c));
    const visible = (id: string) => brandById(id)?.kind === "demo" || mine.has(id);
    const sales = listSales(300).filter((s) => visible(s.brand_id));
    const open = sales.filter((s) => !TERMINAL.includes(s.state));
    const rel = relationshipsFor();
    const ledger = ledgerRows();
    const vendors = rel
      .filter((r) => visible(r.brand_id))
      .map((r) => {
        const rows = ledger.filter((l) => l.brand_id === r.brand_id);
        const auth = d.brands.get(r.brand_id);
        return {
          id: r.brand_id,
          name: r.name,
          kind: r.kind,
          since: r.created_at,
          via: r.via,
          offline: auth?.offline ?? false,
          sold: rows.reduce((a, l) => a + Number(l.qty), 0),
          sales_volume: rows.reduce((a, l) => a + BigInt(l.invoice_amount as string), 0n),
          paid_to_brand: rows.reduce((a, l) => a + BigInt(l.brand_receipt as string), 0n),
          net_margin: rows.reduce((a, l) => a + BigInt(l.net_margin as string), 0n),
          last_sale: rows[0]?.created_at ?? null,
          products: auth?.products() ?? [],
        };
      });
    const visibleLedger = ledger.filter((l) => visible(String(l.brand_id)));
    return c.json(
      json({
        store: { ...RETAILER, pubkey: d.engine.retailerPubkey },
        capacity: { outbound: cap.outbound, inbound: cap.inbound, in_flight_out: cap.inFlightOut, in_flight_in: cap.inFlightIn, reserved: cap.reserved },
        committed: BigInt(kvGet("store_committed") ?? "0"),
        totals: {
          settled: visibleLedger.length,
          volume: visibleLedger.reduce((a, l) => a + BigInt(l.invoice_amount as string), 0n),
          paid_to_brands: visibleLedger.reduce((a, l) => a + BigInt(l.brand_receipt as string), 0n),
          gross_margin: visibleLedger.reduce((a, l) => a + BigInt(l.gross_margin as string), 0n),
          routing_fees: visibleLedger.reduce((a, l) => a + BigInt(l.store_fee as string), 0n),
          net_margin: visibleLedger.reduce((a, l) => a + BigInt(l.net_margin as string), 0n),
        },
        private_pilot_brands: rel.filter((r) => r.kind === "pilot" && !mine.has(r.brand_id)).length,
        open: open.map((s) => ({ ...publicSale(s.id), age_ms: now() - s.updated_at })),
        vendors,
        recent: sales.slice(0, 30).map((s) => ({ ...publicSale(s.id), timeline: undefined, artifacts: undefined })),
      }),
    );
  });

  app.get("/api/retailer/sales", (c) => {
    const mine = new Set(pilotRoles(c));
    const ids = relationshipsFor()
      .map((r) => r.brand_id)
      .filter((id) => brandById(id)?.kind === "demo" || mine.has(id));
    return c.json(json(salePage(ids, saleQuery(c))));
  });

  app.get("/api/retailer/statement.csv", (c) => {
    const mine = new Set(pilotRoles(c));
    const brand = c.req.query("brand");
    const rows = ledgerRows(brand || undefined).filter((r) => brandById(String(r.brand_id))?.kind === "demo" || mine.has(String(r.brand_id)));
    c.header("content-type", "text/csv");
    c.header("content-disposition", `attachment; filename="common-room-${brand ?? "all-brands"}-statement.csv"`);
    return c.body(csv(rows.map((r) => ({ brand: brandById(String(r.brand_id))?.name ?? r.brand_id, ...statementRow(r) }))));
  });

  app.post("/api/retailer/invites", async (c) => {
    if (role(c) !== "retailer" && !isAdmin(c)) return c.json({ error: "Open the store workspace first" }, 401);
    const busy = limited(c, "invite", 10, 3_600_000);
    if (busy) return busy;
    const { note } = z.object({ note: z.string().max(80).default("") }).parse(await c.req.json().catch(() => ({})));
    const code = randomBytes(6).toString("base64url");
    db.prepare("INSERT INTO invites (code, retailer_id, note, created_at) VALUES (?, 'retailer', ?, ?)").run(code, note, now());
    return c.json({ code, path: `/pilot?invite=${code}` });
  });

  app.get("/api/invites/:code", (c) => {
    const inv = db.prepare("SELECT code, note, used_by, created_at FROM invites WHERE code = ?").get(c.req.param("code"));
    return inv ? c.json({ ...inv, retailer: RETAILER }) : c.json({ error: "Unknown invite" }, 404);
  });

  app.post("/api/retailer/sales/:id/reconcile", async (c) => {
    if (role(c) !== "retailer" && !isAdmin(c)) return c.json({ error: "Open the store workspace first" }, 401);
    await d.engine.advance(c.req.param("id"));
    return c.json(json(publicSale(c.req.param("id"))));
  });

  // ---- testnet pilot: brands created by visitors, settled on Tillshare's pilot node
  app.post("/api/pilot/brands", async (c) => {
    const busy = limited(c, "pilot-brand", 5, 3_600_000) ?? (isAdmin(c) || allow("pilot:global", 200, 86_400_000) ? null : c.json({ error: "The pilot is full for today." }, 429));
    if (busy) return busy;
    const body = z
      .object({ name: z.string().trim().min(2).max(40), craft: z.string().trim().min(2).max(60), invite: z.string().max(20).optional() })
      .parse(await c.req.json());
    const invite = body.invite ? (db.prepare("SELECT code, used_by FROM invites WHERE code = ?").get(body.invite) as { code: string; used_by: string | null } | undefined) : undefined;
    if (body.invite && (!invite || invite.used_by)) return c.json({ error: "That invite is unknown or already used" }, 400);
    const id = `p-${randomBytes(5).toString("hex")}`;
    const profile: BrandProfile = { id, name: body.name, craft: body.craft, location: "Testnet pilot brand", story: "", node: "pilot", kind: "pilot" };
    db.prepare("INSERT INTO brands (id, name, craft, location, story, node, kind, created_at) VALUES (?, ?, ?, ?, '', 'pilot', 'pilot', ?)").run(id, profile.name, profile.craft, profile.location, now());
    db.prepare("INSERT INTO relationships (brand_id, retailer_id, status, via, created_at) VALUES (?, 'retailer', 'active', ?, ?)").run(id, invite ? "invite" : "pilot-request", now());
    if (invite) db.prepare("UPDATE invites SET used_by = ? WHERE code = ?").run(id, invite.code);
    const auth = d.makeBrand(profile);
    await auth.init();
    d.brands.set(id, auth);
    logEvent(null, "pilot.brand_created", { id, via: invite ? "invite" : "pilot-request" });
    return c.json({ brand: { ...profile, pubkey: auth.pubkey }, token: issueSession(`pilot:${id}`, 30 * 86_400_000) });
  });

  app.post("/api/pilot/brands/:id/products", async (c) => {
    const id = c.req.param("id");
    if (!ownsBrand(c, id) || brandById(id)?.kind !== "pilot") return c.json({ error: "Open this pilot brand's workspace first" }, 401);
    if (listProducts(id).length >= 8) return c.json({ error: "Pilot brands can list up to eight products" }, 400);
    const body = z
      .object({
        title: z.string().trim().min(2).max(50),
        detail: z.string().trim().max(80).default(""),
        image: z.enum(IMAGES as [string, ...string[]]),
        price: z.number().min(2).max(200),
        share: z.number().min(1).max(200),
        stock: z.number().int().min(1).max(500),
      })
      .parse(await c.req.json());
    if (body.share >= body.price) return c.json({ error: "Your share must be less than the shelf price" }, 400);
    const sku = `${id.slice(2, 6).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;
    db.prepare(
      "INSERT INTO products (sku, brand_id, title, detail, image, retail_price, brand_share, stock, scenario_only, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
    ).run(sku, id, body.title, body.detail, body.image, ckbToShannons(body.price).toString(), ckbToShannons(body.share).toString(), body.stock, now());
    return c.json(json(productBySku(sku)));
  });

  // ---- brand workspace (demo and pilot)
  app.get("/api/brands/:id/overview", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand) return c.json({ error: "Unknown brand" }, 404);
    if (brand.shared && !ownsBrand(c, brand.profile.id)) return c.json({ error: "This pilot brand is private to its owner" }, 403);
    const stale = brand.sales().filter((s) => s.status === "Open" || s.status === "Received").slice(0, 25);
    await Promise.all(stale.map((s) => brand.status(s.payment_hash as Hex).catch(() => null)));
    const earnings = await brand.earnings().catch(() => null);
    const upstream = db.prepare("SELECT * FROM upstream_payments WHERE brand_id = ? ORDER BY created_at DESC LIMIT 20").all(brand.profile.id);
    const counts = db
      .prepare(
        `SELECT sku, SUM(CASE WHEN status = 'Paid' THEN qty ELSE 0 END) AS sold,
                SUM(CASE WHEN status IN ('Reserving', 'Open', 'Received') THEN qty ELSE 0 END) AS held,
                SUM(CASE WHEN status = 'Paid' THEN 1 ELSE 0 END) AS paid
         FROM brand_authorizations WHERE brand_id = ? GROUP BY sku`,
      )
      .all(brand.profile.id) as { sku: string; sold: number; held: number; paid: number }[];
    const by_sku = Object.fromEntries(counts.map((r) => [r.sku, { sold: r.sold, held: r.held }]));
    // Recent rows only, for older clients; the full history is paginated at /api/brands/:id/sales.
    const sales = brand.sales().slice(0, 50).map((s) => ({ ...s, sale: getSaleByHash(s.payment_hash)?.state ?? null }));
    const ledger = ledgerRows(brand.profile.id);
    return c.json(
      json({
        profile: brand.profile,
        pubkey: brand.pubkey,
        offline: brand.offline,
        earnings,
        received_total: ledger.reduce((a, l) => a + BigInt(l.brand_receipt as string), 0n),
        products: brand.products(),
        by_sku,
        paid_count: counts.reduce((a, r) => a + r.paid, 0),
        retailers: db.prepare("SELECT retailer_id, status, via, created_at FROM relationships WHERE brand_id = ?").all(brand.profile.id).map((r) => ({ ...r, name: RETAILER.name })),
        sales,
        upstream,
      }),
    );
  });

  app.get("/api/brands/:id/sales", (c) => {
    const brand = brandById(c.req.param("id"));
    if (!brand) return c.json({ error: "Unknown brand" }, 404);
    if (brand.kind === "pilot" && !ownsBrand(c, brand.id)) return c.json({ error: "This pilot brand is private to its owner" }, 403);
    return c.json(json(salePage([brand.id], saleQuery(c))));
  });

  app.get("/api/brands/:id/statement.csv", (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand || (brand.shared && !ownsBrand(c, brand.profile.id))) return c.json({ error: "Unknown brand" }, 404);
    c.header("content-type", "text/csv");
    c.header("content-disposition", `attachment; filename="${brand.profile.id}-statement.csv"`);
    return c.body(csv(ledgerRows(brand.profile.id).map(statementRow)));
  });

  app.post("/api/brands/:id/upstream-invoice", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand || !ownsBrand(c, brand.profile.id)) return c.json({ error: "Open this brand's workspace first" }, 401);
    const busy = limited(c, "upstream", 6, 60_000);
    if (busy) return busy;
    const { amount, note } = z.object({ amount: z.number().positive().max(500), note: z.string().min(2).max(60) }).parse(await c.req.json());
    const inv = await nodes.upstream.newInvoice({
      amount: ckbToShannons(amount),
      description: JSON.stringify({ po: note, from: UPSTREAM.name, to: brand.profile.name }),
      expirySeconds: 900,
    });
    return c.json({ invoice: inv.invoice_address, payment_hash: inv.invoice.data.payment_hash, amount: big(inv.invoice.amount).toString(), note });
  });

  // Pays the brand's supplier from sale proceeds; optionally restocks consigned inventory once paid.
  app.post("/api/brands/:id/pay-upstream", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    if (!brand || !ownsBrand(c, brand.profile.id)) return c.json({ error: "Open this brand's workspace first" }, 401);
    const busy = limited(c, "pay-upstream", 4, 60_000);
    if (busy) return busy;
    const { invoice, note, restock } = z
      .object({
        invoice: z.string().min(20),
        note: z.string().max(60).default("Supplier invoice"),
        restock: z.object({ sku: z.string(), units: z.number().int().min(1).max(200) }).optional(),
      })
      .parse(await c.req.json());
    const parsed = await brand.node.parseInvoice(invoice);
    const upstreamKey = (await nodes.upstream.nodeInfo()).pubkey;
    const payee = Object.assign({}, ...parsed.data.attrs).payee_public_key;
    if (payee !== upstreamKey) return c.json({ error: "Only invoices from the brand's registered supplier can be paid in the demo" }, 400);
    if (restock && productBySku(restock.sku)?.brandId !== brand.profile.id) return c.json({ error: "That product is not this brand's" }, 400);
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
    db.prepare("UPDATE upstream_payments SET status = ?, fee = ?, updated_at = ? WHERE payment_hash = ?").run(p.status, big(p.fee).toString(), now(), hash);
    let after = await brand.earnings();
    for (let i = 0; i < 20 && p.status === "Success" && !brand.shared && after.spendable === before.spendable; i++) {
      await new Promise((r) => setTimeout(r, 200));
      after = await brand.earnings();
    }
    db.prepare("UPDATE upstream_payments SET after_receivable = ? WHERE payment_hash = ?").run(after.receivable.toString(), hash);
    if (p.status === "Success" && restock) {
      db.prepare("UPDATE products SET stock = stock + ? WHERE sku = ?").run(restock.units, restock.sku);
      logEvent(null, "brand.restocked", { brand: brand.profile.id, sku: restock.sku, units: restock.units, paid_with: hash });
    }
    return c.json(json({ status: p.status, fee: big(p.fee), before, after, payment_hash: hash, restocked: p.status === "Success" ? restock ?? null : null }));
  });

  app.post("/api/brands/:id/authorizations/:hash/withdraw", async (c) => {
    const brand = d.brands.get(c.req.param("id"));
    // Withdrawing voids someone's live checkout, so only the operator or a pilot brand's owner may do it.
    if (!brand || !(isAdmin(c) || (brand.shared && ownsBrand(c, brand.profile.id)))) return c.json({ error: "Not allowed" }, 401);
    await brand.withdraw(c.req.param("hash") as Hex);
    return c.json({ ok: true });
  });

  return app;
}

async function metrics(d: Deps) {
  const sales = db.prepare("SELECT state FROM sales").all() as { state: string }[];
  const byState: Record<string, number> = {};
  for (const s of sales) byState[s.state] = (byState[s.state] ?? 0) + 1;
  const ev = db.prepare("SELECT sale_id, type, at FROM events WHERE type IN ('held', 'brand_paid', 'settled')").all() as { sale_id: string; type: string; at: number }[];
  const t: Record<string, Record<string, number>> = {};
  for (const e of ev) (t[e.sale_id] ??= {})[e.type] = e.at;
  const holdToBrand = Object.values(t).filter((x) => x.held && x.brand_paid).map((x) => x.brand_paid! - x.held!);
  const holdToSettle = Object.values(t).filter((x) => x.held && x.settled).map((x) => x.settled! - x.held!);
  const totals = ledgerTotals();
  const cap = await storeCapacity(d.engine.retailer, d.engine.hubPubkey).catch(() => null);
  const committed = BigInt(kvGet("store_committed") ?? "0");
  return {
    counts: byState,
    settled: Number(totals.sales),
    // All money figures come from the node-reconciled ledger (one row per settled sale).
    money: {
      invoice_volume: totals.volume,
      brand_receipts: totals.brand_receipts,
      store_gross_margin: totals.gross,
      store_routing_fees: totals.store_fees,
      store_net_margin: totals.net,
      customer_routing_fees: totals.customer_fees,
      sales_paid_by_external_wallets: totals.external_payers,
      brand_node_paid_confirmations: totals.brand_paid_confirmed,
    },
    // Record-versus-node cross-checks; each count should equal the number of settled sales.
    checks: ledgerChecks(),
    // Back-compatible fields for older clients.
    volume: totals.volume,
    brand_payouts: totals.brand_receipts,
    fees: { customer_total: totals.customer_fees, store_to_brand_total: totals.store_fees },
    store_committed: committed,
    turnover: committed > 0n ? Number((totals.brand_receipts * 1000n) / committed) / 1000 : null,
    max_concurrent_brand_legs: Number(kvGet("max_concurrent") ?? 0),
    concurrency_note: "Observed: the most sales the engine had held or paying the brand at the same moment. Not a throughput benchmark.",
    latency_ms: {
      hold_to_brand_paid_p50: pct(holdToBrand, 50),
      hold_to_settle_p50: pct(holdToSettle, 50),
      hold_to_settle_p95: pct(holdToSettle, 95),
      samples: holdToSettle.length,
    },
    capacity: cap && { outbound: cap.outbound, inbound: cap.inbound },
    as_of: now(),
  };
}

async function network(d: Deps) {
  const roles: Role[] = ["hub", "retailer", "brand-a", "brand-b", "upstream", "wallet", "pilot"];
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
