import { db, logEvent, now, tx } from "../store/db.js";

export type SaleState =
  | "awaiting_payment" // brand authorization + store invoice issued; no customer money yet
  | "held" // customer's payment is locked at the store's node, not collected
  | "paying_brand" // store has sent the brand payment (intent persisted before the call)
  | "brand_paid" // brand released its preimage; store may now collect
  | "settled" // store collected; customer's payment complete
  | "refunding" // store is releasing the customer's held payment
  | "refunded"
  | "expired" // customer never paid
  | "blocked" // refused before any customer money moved
  | "missed"; // brand was paid but the customer's payment expired before the store collected: the store's loss

export const TERMINAL: SaleState[] = ["settled", "refunded", "expired", "blocked", "missed"];

// Every allowed edge. The store may only release (refund) the customer before the brand leg succeeds;
// once the brand is paid the only exit is settlement, and fnn itself refuses cancel_invoice at that point.
const EDGES: Record<SaleState, SaleState[]> = {
  awaiting_payment: ["held", "expired", "blocked"],
  held: ["paying_brand", "refunding"],
  paying_brand: ["brand_paid", "refunding"],
  brand_paid: ["settled", "missed"],
  refunding: ["refunded", "brand_paid"],
  settled: [],
  refunded: [],
  expired: [],
  blocked: [],
  missed: [],
};

export interface Sale {
  id: string;
  order_id: string;
  sku: string;
  brand_id: string;
  qty: number;
  retail_amount: string;
  brand_amount: string;
  payment_hash: `0x${string}`;
  brand_invoice: string;
  retailer_invoice: string;
  state: SaleState;
  incoming_expiry: number | null;
  preimage: `0x${string}` | null;
  failure: string | null;
  channel: string;
  access_token: string | null;
  created_at: number;
  updated_at: number;
  version: number;
}

export class IllegalTransition extends Error {}

export function getSale(id: string): Sale | undefined {
  return db.prepare("SELECT * FROM sales WHERE id = ?").get(id) as Sale | undefined;
}

export function getSaleByHash(hash: string): Sale | undefined {
  return db.prepare("SELECT * FROM sales WHERE payment_hash = ?").get(hash) as Sale | undefined;
}

export function listSales(limit = 100): Sale[] {
  return db.prepare("SELECT * FROM sales ORDER BY created_at DESC LIMIT ?").all(limit) as unknown as Sale[];
}

export interface SaleQuery {
  brandIds: string[];
  q?: string;
  states?: string[];
  page: number;
  size: number;
  order: "newest" | "oldest";
}

// One page of sales for the given brands, searchable by order id, product title or brand name.
export function searchSales(f: SaleQuery): { rows: Sale[]; total: number } {
  if (!f.brandIds.length) return { rows: [], total: 0 };
  const where = [`s.brand_id IN (${f.brandIds.map(() => "?").join(",")})`];
  const args: string[] = [...f.brandIds];
  if (f.states?.length) {
    where.push(`s.state IN (${f.states.map(() => "?").join(",")})`);
    args.push(...f.states);
  }
  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(s.order_id LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR b.name LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  const from = `FROM sales s LEFT JOIN products p ON p.sku = s.sku LEFT JOIN brands b ON b.id = s.brand_id WHERE ${where.join(" AND ")}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...args) as { n: number }).n;
  const rows = db
    .prepare(`SELECT s.* ${from} ORDER BY s.created_at ${f.order === "oldest" ? "ASC" : "DESC"}, s.id LIMIT ? OFFSET ?`)
    .all(...args, f.size, (f.page - 1) * f.size) as unknown as Sale[];
  return { rows, total };
}

export function openSales(): Sale[] {
  return db
    .prepare(`SELECT * FROM sales WHERE state NOT IN (${TERMINAL.map(() => "?").join(",")}) ORDER BY created_at`)
    .all(...TERMINAL) as unknown as Sale[];
}

export function insertSale(s: Omit<Sale, "state" | "incoming_expiry" | "preimage" | "failure" | "created_at" | "updated_at" | "version">) {
  const t = now();
  tx(() => {
    db.prepare(
      `INSERT INTO sales (id, order_id, sku, brand_id, qty, retail_amount, brand_amount, payment_hash, brand_invoice, retailer_invoice, state, channel, access_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', ?, ?, ?, ?)`,
    ).run(s.id, s.order_id, s.sku, s.brand_id, s.qty, s.retail_amount, s.brand_amount, s.payment_hash, s.brand_invoice, s.retailer_invoice, s.channel, s.access_token, t, t);
    logEvent(s.id, "authorized", { order: s.order_id, hash: s.payment_hash, brand_amount: s.brand_amount, retail_amount: s.retail_amount });
  });
  return getSale(s.id)!;
}

// Compare-and-set transition: only one concurrent caller can move a sale out of a given state.
export function transition(
  sale: Sale,
  to: SaleState,
  patch: Partial<Pick<Sale, "incoming_expiry" | "preimage" | "failure">> = {},
  event: Record<string, unknown> = {},
): Sale | null {
  if (!EDGES[sale.state].includes(to)) throw new IllegalTransition(`${sale.state} -> ${to}`);
  if (patch.preimage && sale.preimage && patch.preimage !== sale.preimage) throw new IllegalTransition("preimage changed");
  // The state change and its evidence event commit together or not at all.
  const changed = tx(() => {
    const res = db
      .prepare(
        `UPDATE sales SET state = ?, incoming_expiry = COALESCE(?, incoming_expiry), preimage = COALESCE(?, preimage),
         failure = COALESCE(?, failure), updated_at = ?, version = version + 1 WHERE id = ? AND version = ? AND state = ?`,
      )
      .run(to, patch.incoming_expiry ?? null, patch.preimage ?? null, patch.failure ?? null, now(), sale.id, sale.version, sale.state);
    if (res.changes !== 1) return false;
    logEvent(sale.id, to, { from: sale.state, ...patch, ...event });
    return true;
  });
  if (!changed) return null;
  return getSale(sale.id)!;
}

export function saleEvents(id: string) {
  return (db.prepare("SELECT at, type, data FROM events WHERE sale_id = ? ORDER BY id").all(id) as { at: number; type: string; data: string }[]).map(
    (e) => ({ at: e.at, type: e.type, data: JSON.parse(e.data) as Record<string, unknown> }),
  );
}
