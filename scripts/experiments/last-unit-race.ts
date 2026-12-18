// Live last-unit race against the deployed testnet service. For each product with exactly one unit, two tills send
// their checkout requests at the same instant (both are built first, then released together at a shared start time).
// Most winners pay; some abandon, to show the unit comes back when the unpaid checkout expires.
// Usage: API=https://tillshare-api.fly.dev npx tsx last-unit-race.ts <out.jsonl> [rounds] [abandon]
import { appendFileSync } from "node:fs";

const API = process.env.API ?? "https://tillshare-api.fly.dev";
const [out, roundsArg, abandonArg] = process.argv.slice(2);
const ROUNDS = Number(roundsArg ?? 8);
const ABANDON = Number(abandonArg ?? 2);
const log = (event: string, data: Record<string, unknown> = {}) => {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data });
  appendFileSync(out!, line + "\n");
  console.log(line.slice(0, 300));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(path: string, init: RequestInit & { session?: string; token?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.session) headers["x-tillshare-session"] = init.session;
  if (init.token) headers["x-checkout-token"] = init.token;
  const sent = Date.now();
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body: body as Record<string, any>, sent, received: Date.now() };
}

async function main() {
  const brand = await call("/api/pilot/brands", { method: "POST", body: JSON.stringify({ name: "Last Unit Race Co.", craft: "One-of-a-kind test pieces" }) });
  if (brand.status !== 200) throw new Error(`brand: ${JSON.stringify(brand.body)}`);
  const owner = brand.body.token as string;
  const brandId = brand.body.brand.id as string;
  log("brand", { brand_id: brandId, pubkey: brand.body.brand.pubkey });
  // Two tills, each with its own store session.
  const tills = [(await call("/api/session", { method: "POST", body: JSON.stringify({ role: "retailer" }) })).body.token, (await call("/api/session", { method: "POST", body: JSON.stringify({ role: "retailer" }) })).body.token];

  const rounds: { sku: string; winner?: any; abandon: boolean }[] = [];
  for (let i = 0; i < ROUNDS; i++) {
    const p = await call(`/api/pilot/brands/${brandId}/products`, {
      method: "POST",
      session: owner,
      body: JSON.stringify({ title: `Single piece ${i + 1}`, detail: "Exactly one unit", image: "/products/bowl.jpg", price: 3, share: 2, stock: 1 }),
    });
    if (p.status !== 200) throw new Error(`product: ${JSON.stringify(p.body)}`);
    const sku = p.body.sku as string;
    // Barrier: both requests are prepared, then released together at one instant.
    const startAt = Date.now() + 400;
    const race = await Promise.all(
      tills.map(async (session, t) => {
        await sleep(startAt - Date.now());
        const r = await call("/api/checkouts", { method: "POST", session, body: JSON.stringify({ sku, qty: 1 }) });
        return { till: t + 1, ...r };
      }),
    );
    const ok = race.filter((r) => r.status === 200);
    log("race", {
      round: i + 1,
      sku,
      start_at: new Date(startAt).toISOString(),
      results: race.map((r) => ({ till: r.till, status: r.status, sent_ms: r.sent - startAt, received_ms: r.received - startAt, sale: r.body.id ?? null, order: r.body.order ?? null, error: r.body.error ?? null })),
      overlap: race.every((a) => race.every((b) => a.sent < b.received)),
      winners: ok.length,
    });
    const abandon = i >= ROUNDS - ABANDON;
    rounds.push({ sku, winner: ok[0]?.body, abandon });
    await sleep(11_000); // checkout creation is rate limited per address
  }

  for (const [i, r] of rounds.entries()) {
    if (!r.winner || r.abandon) continue;
    const paid = await call(`/api/checkouts/${r.winner.id}/pay`, { method: "POST", token: r.winner.access_token });
    log("pay", { round: i + 1, sale: r.winner.id, status: paid.status, error: paid.body.error ?? null });
    await sleep(6_000);
  }
  await sleep(10_000);
  const snapshot = async (label: string) => {
    const o = await call(`/api/brands/${brandId}/overview`, { session: owner });
    const sales = await call(`/api/brands/${brandId}/sales?size=50`, { session: owner });
    log(label, {
      products: (o.body.products as any[]).map((p) => ({ sku: p.sku, stock: p.stock, available: p.available, sold: o.body.by_sku?.[p.sku]?.sold ?? 0, held: o.body.by_sku?.[p.sku]?.held ?? 0 })),
      paid_count: o.body.paid_count,
      sales: (sales.body.rows as any[]).map((s) => ({ order: s.order, sku: s.product.sku, state: s.state, brand_node_status: s.brand_node_status })),
    });
  };
  await snapshot("after_payments");
  // Abandoned checkouts expire after 15 minutes plus the engine's grace; then the unit must be available again.
  const abandoned = rounds.filter((r) => r.abandon && r.winner);
  if (abandoned.length) {
    const wait = Math.max(0, Math.max(...abandoned.map((r) => r.winner.created_at)) + 15 * 60_000 + 60_000 - Date.now());
    log("waiting_for_abandoned_to_expire", { seconds: Math.round(wait / 1000) });
    await sleep(wait);
    await snapshot("after_abandoned_expired");
    // The released unit can be sold again.
    const again = await call("/api/checkouts", { method: "POST", session: tills[0], body: JSON.stringify({ sku: abandoned[0]!.sku, qty: 1 }) });
    log("resell_released_unit", { status: again.status, sale: again.body.id ?? null, error: again.body.error ?? null });
    if (again.status === 200) {
      const paid = await call(`/api/checkouts/${again.body.id}/pay`, { method: "POST", token: again.body.access_token });
      log("pay_released_unit", { status: paid.status });
      await sleep(10_000);
      await snapshot("final");
    }
  }
}

main().catch((e) => {
  log("error", { message: (e as Error).message });
  process.exit(1);
});
