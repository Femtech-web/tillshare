import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";

const buckets = new Map<string, number[]>();

// Sliding-window limiter: at most `max` hits per `windowMs` for a key.
export function allow(key: string, max: number, windowMs: number): boolean {
  const t = Date.now();
  const hits = (buckets.get(key) ?? []).filter((x) => t - x < windowMs);
  if (hits.length >= max) {
    buckets.set(key, hits);
    return false;
  }
  hits.push(t);
  buckets.set(key, hits);
  return true;
}

export type WorkspaceRole = "retailer" | "brand-a" | "brand-b" | `pilot:${string}`;

export function issueSession(role: WorkspaceRole, ttlMs = 6 * 3_600_000) {
  const body = Buffer.from(JSON.stringify({ role, exp: Date.now() + ttlMs })).toString("base64url");
  const sig = createHmac("sha256", config.sessionSecret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readSession(token: string | undefined): WorkspaceRole | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", config.sessionSecret).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const { role, exp } = JSON.parse(Buffer.from(body, "base64url").toString()) as { role: WorkspaceRole; exp: number };
  return exp > Date.now() ? role : null;
}
