import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../config.js";

mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(join(config.dataDir, `tillshare-${config.network}.db`));
db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");

db.exec(`
CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  sku TEXT NOT NULL,
  brand_id TEXT NOT NULL,
  qty INTEGER NOT NULL,
  retail_amount TEXT NOT NULL,
  brand_amount TEXT NOT NULL,
  payment_hash TEXT NOT NULL UNIQUE,
  brand_invoice TEXT NOT NULL,
  retailer_invoice TEXT NOT NULL,
  state TEXT NOT NULL,
  incoming_expiry INTEGER,
  preimage TEXT,
  failure TEXT,
  channel TEXT NOT NULL DEFAULT 'checkout',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sales_state ON sales(state);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id TEXT,
  at INTEGER NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_sale ON events(sale_id);
CREATE TABLE IF NOT EXISTS brand_authorizations (
  payment_hash TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  qty INTEGER NOT NULL,
  order_id TEXT NOT NULL UNIQUE,
  retailer TEXT NOT NULL,
  amount TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_payments (
  payment_hash TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL,
  status TEXT NOT NULL,
  fee TEXT,
  client TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS upstream_payments (
  payment_hash TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL,
  fee TEXT,
  before_receivable TEXT,
  after_receivable TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scenario_runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  result TEXT
);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger (
  sale_id TEXT PRIMARY KEY,
  payment_hash TEXT NOT NULL,
  invoice_amount TEXT NOT NULL,
  customer_fee TEXT,
  customer_debit TEXT,
  brand_receipt TEXT NOT NULL,
  store_fee TEXT NOT NULL,
  gross_margin TEXT NOT NULL,
  net_margin TEXT NOT NULL,
  payer TEXT NOT NULL,
  brand_node_status TEXT NOT NULL,
  reconciled_at INTEGER NOT NULL
);
`);

// Additive migrations for databases created by earlier releases.
for (const sql of [
  "ALTER TABLE sales ADD COLUMN access_token TEXT",
  "ALTER TABLE sales ADD COLUMN brand_ref TEXT",
  "ALTER TABLE ledger ADD COLUMN store_invoice_status TEXT",
  "ALTER TABLE upstream_payments ADD COLUMN fee_cap TEXT",
  "ALTER TABLE upstream_payments ADD COLUMN restock_sku TEXT",
  "ALTER TABLE upstream_payments ADD COLUMN restock_units INTEGER",
  "ALTER TABLE upstream_payments ADD COLUMN restocked_at INTEGER",
]) {
  try {
    db.exec(sql);
  } catch {
    // column already exists
  }
}

export const now = () => Date.now();

export function logEvent(saleId: string | null, type: string, data: Record<string, unknown> = {}) {
  db.prepare("INSERT INTO events (sale_id, at, type, data) VALUES (?, ?, ?, ?)").run(
    saleId,
    now(),
    type,
    JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

export function kvGet(key: string): string | undefined {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

export function kvSet(key: string, value: string) {
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

let depth = 0;

// Re-entrant: nested calls join the outer transaction.
export function tx<T>(fn: () => T): T {
  if (depth > 0) return fn();
  db.exec("BEGIN IMMEDIATE");
  depth++;
  try {
    const out = fn();
    depth--;
    db.exec("COMMIT");
    return out;
  } catch (e) {
    depth--;
    db.exec("ROLLBACK");
    throw e;
  }
}
