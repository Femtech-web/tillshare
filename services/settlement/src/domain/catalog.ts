import type { Role } from "../config.js";
import { db, now } from "../store/db.js";

export interface BrandProfile {
  id: string;
  node: Role;
  name: string;
  craft: string;
  location: string;
  story: string;
  kind: "demo" | "pilot";
}

export interface ConsignedProduct {
  sku: string;
  brandId: string;
  title: string;
  detail: string;
  image: string;
  retailPrice: bigint;
  brandShare: bigint;
  stock: number;
  // Used only by the outage scenario; priced above every real item so the node's memory of the
  // induced failure never caps routes for real products.
  scenarioOnly?: boolean;
}

const CKB = 100_000_000n;

export const RETAILER = {
  id: "retailer",
  name: "Common Room",
  kind: "Multi-brand boutique",
  location: "Demo retailer · CKB testnet",
};

export const UPSTREAM = { id: "upstream", name: "Sparrow Clay Works", kind: "Materials supplier" };

// Fictional demo participants whose Fiber nodes Tillshare operates on testnet.
const DEMO_BRANDS: BrandProfile[] = [
  { id: "brand-a", node: "brand-a", kind: "demo", name: "Halden Ceramics", craft: "Wheel-thrown, hand-glazed ceramics", location: "Demo brand", story: "A two-person studio supplying cups and bowls to stores on consignment." },
  { id: "brand-b", node: "brand-b", kind: "demo", name: "Marrow Linen", craft: "Small-batch linen goods", location: "Demo brand", story: "Undyed linen woven in short runs and stocked by independent shops." },
];

const DEMO_PRODUCTS: ConsignedProduct[] = [
  { sku: "HAL-CUP-01", brandId: "brand-a", title: "Speckled stoneware cup", detail: "Iron-flecked clay, satin glaze, 260 ml", image: "/products/cup.jpg", retailPrice: 12n * CKB, brandShare: 9n * CKB, stock: 5000 },
  { sku: "HAL-BWL-02", brandId: "brand-a", title: "Hand-painted bowl", detail: "Glazed earthenware, 18 cm, made to order", image: "/products/bowl.jpg", retailPrice: 18n * CKB, brandShare: 13n * CKB, stock: 3000 },
  { sku: "MAR-TOT-01", brandId: "brand-b", title: "Undyed linen tote", detail: "Heavyweight linen, natural", image: "/products/tote.jpg", retailPrice: 15n * CKB, brandShare: 11n * CKB, stock: 4000 },
  { sku: "MAR-THR-02", brandId: "brand-b", title: "Linen throw", detail: "130 × 170 cm, stonewashed", image: "/products/throw.jpg", retailPrice: 24n * CKB, brandShare: 18n * CKB, stock: 2000 },
  { sku: "MAR-OUTAGE-TEST", brandId: "brand-b", title: "Outage test order", detail: "Scenario-only item for the brand-failure test", image: "/products/throw.jpg", retailPrice: 80n * CKB, brandShare: 60n * CKB, stock: 100000, scenarioOnly: true },
];

db.exec(`
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  craft TEXT NOT NULL,
  location TEXT NOT NULL,
  story TEXT NOT NULL,
  node TEXT NOT NULL,
  kind TEXT NOT NULL,
  owner_hash TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  sku TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  image TEXT NOT NULL,
  retail_price TEXT NOT NULL,
  brand_share TEXT NOT NULL,
  stock INTEGER NOT NULL,
  scenario_only INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS relationships (
  brand_id TEXT NOT NULL,
  retailer_id TEXT NOT NULL,
  status TEXT NOT NULL,
  via TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (brand_id, retailer_id)
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  retailer_id TEXT NOT NULL,
  note TEXT NOT NULL,
  used_by TEXT,
  created_at INTEGER NOT NULL
);
`);

for (const b of DEMO_BRANDS) {
  db.prepare("INSERT OR IGNORE INTO brands (id, name, craft, location, story, node, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    b.id, b.name, b.craft, b.location, b.story, b.node, b.kind, now(),
  );
  db.prepare("INSERT OR IGNORE INTO relationships (brand_id, retailer_id, status, via, created_at) VALUES (?, 'retailer', 'active', 'demo', ?)").run(b.id, now());
}
for (const p of DEMO_PRODUCTS) {
  db.prepare(
    "INSERT OR IGNORE INTO products (sku, brand_id, title, detail, image, retail_price, brand_share, stock, scenario_only, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(p.sku, p.brandId, p.title, p.detail, p.image, p.retailPrice.toString(), p.brandShare.toString(), p.stock, p.scenarioOnly ? 1 : 0, now());
}

interface ProductRow {
  sku: string;
  brand_id: string;
  title: string;
  detail: string;
  image: string;
  retail_price: string;
  brand_share: string;
  stock: number;
  scenario_only: number;
}

const toProduct = (r: ProductRow): ConsignedProduct => ({
  sku: r.sku,
  brandId: r.brand_id,
  title: r.title,
  detail: r.detail,
  image: r.image,
  retailPrice: BigInt(r.retail_price),
  brandShare: BigInt(r.brand_share),
  stock: r.stock,
  scenarioOnly: r.scenario_only === 1,
});

export function productBySku(sku: string): ConsignedProduct | undefined {
  const r = db.prepare("SELECT * FROM products WHERE sku = ?").get(sku) as ProductRow | undefined;
  return r ? toProduct(r) : undefined;
}

export function listProducts(brandId?: string, includeScenario = false): ConsignedProduct[] {
  const rows = (brandId
    ? db.prepare("SELECT * FROM products WHERE brand_id = ? ORDER BY created_at, sku").all(brandId)
    : db.prepare("SELECT * FROM products ORDER BY created_at, sku").all()) as unknown as ProductRow[];
  return rows.map(toProduct).filter((p) => includeScenario || !p.scenarioOnly);
}

export function listBrands(kind?: "demo" | "pilot"): BrandProfile[] {
  const rows = (kind ? db.prepare("SELECT * FROM brands WHERE kind = ? ORDER BY created_at").all(kind) : db.prepare("SELECT * FROM brands ORDER BY created_at").all()) as unknown as BrandProfile[];
  return rows;
}

export function brandById(id: string): BrandProfile | undefined {
  return db.prepare("SELECT * FROM brands WHERE id = ?").get(id) as BrandProfile | undefined;
}

export function relationshipsFor(retailerId = "retailer") {
  return db
    .prepare("SELECT r.brand_id, r.status, r.via, r.created_at, b.name, b.kind FROM relationships r JOIN brands b ON b.id = r.brand_id WHERE r.retailer_id = ? ORDER BY r.created_at")
    .all(retailerId) as { brand_id: string; status: string; via: string; created_at: number; name: string; kind: string }[];
}

export function isActiveRelationship(brandId: string, retailerId = "retailer") {
  return !!db.prepare("SELECT 1 FROM relationships WHERE brand_id = ? AND retailer_id = ? AND status = 'active'").get(brandId, retailerId);
}
