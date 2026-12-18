import { FiberNode } from "./fiber/rpc.js";

export type Role = "hub" | "retailer" | "brand-a" | "brand-b" | "upstream" | "wallet" | "pilot";
export type Network = "devnet" | "testnet";

const HOUR = 3_600_000;

const DEFAULT_PORTS: Record<Network, Record<Role, number>> = {
  testnet: { hub: 8331, retailer: 8332, "brand-a": 8333, "brand-b": 8334, upstream: 8335, wallet: 8336, pilot: 8337 },
  devnet: { wallet: 21714, hub: 21715, retailer: 21716, "brand-a": 21717, upstream: 21718, "brand-b": 21719, pilot: 21719 },
};

const network = (process.env.TILLSHARE_NETWORK ?? "devnet") as Network;
const currency = network === "testnet" ? "Fibt" : "Fibd";

function nodeUrl(role: Role) {
  const key = `FNN_RPC_${role.replace("-", "_").toUpperCase()}`;
  return process.env[key] ?? `http://127.0.0.1:${DEFAULT_PORTS[network][role]}`;
}

function missing(name: string): never {
  throw new Error(`${name} must be set in production`);
}

export const config = {
  network,
  port: Number(process.env.PORT ?? 8787),
  dataDir: process.env.DATA_DIR ?? "./.data",
  adminToken: process.env.ADMIN_TOKEN ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? (process.env.FLY_APP_NAME ? missing("SESSION_SECRET") : "dev-only-session-secret"),
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3000").split(","),
  hubP2pAddr: process.env.HUB_P2P_ADDR ?? (network === "testnet" ? "/ip4/127.0.0.1/tcp/8231" : "/ip4/127.0.0.1/tcp/8345"),
  explorer: network === "testnet" ? "https://testnet.explorer.nervos.org" : null,
  // A retailer must be able to settle on-chain after paying a brand: incoming TLC expiry must exceed
  // the outgoing payment's expiry by at least one mainnet commitment delay (~4h) plus a buffer.
  safetyMarginMs: Number(process.env.SAFETY_MARGIN_MS ?? 4 * HOUR + 30 * 60_000),
  brandFinalExpiryMs: 160 * 60_000,
  hubExpiryDeltaMs: 4 * HOUR,
  // Longest a customer's money may stay locked if the retailer disappears.
  customerLockCapMs: 24 * HOUR,
  checkoutTtlSeconds: 15 * 60,
  // fnn stops holding a payment when the hold invoice expires, so the store invoice must outlive the store's
  // payment to the brand. The 15-minute checkout window is enforced by cancelling unpaid invoices instead.
  storeInvoiceExpirySeconds: 24 * 60 * 60,
  // Pay requires the checkout's capability token once every client sends it.
  requireCheckoutToken: process.env.REQUIRE_CHECKOUT_TOKEN === "1",
  stewardFloor: BigInt(process.env.STEWARD_FLOOR_CKB ?? "2500") * 100_000_000n,
  routingFeeCeilingPpm: 5_000n,
};

export const retailerFinalExpiryMs =
  config.brandFinalExpiryMs + config.hubExpiryDeltaMs + config.safetyMarginMs + HOUR;

export const nodes: Record<Role, FiberNode> = Object.fromEntries(
  (["hub", "retailer", "brand-a", "brand-b", "upstream", "wallet", "pilot"] as Role[]).map((r) => [r, new FiberNode(r, nodeUrl(r), currency)]),
) as Record<Role, FiberNode>;
