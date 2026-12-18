export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { session?: string | null }): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init?.session) headers["x-tillshare-session"] = init.session;
  const res = await fetch(`${API}${path}`, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string>) }, cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || body?.error) throw new ApiError(body?.error ?? `Request failed (${res.status})`, res.status);
  return body;
}

export async function workspaceSession(role: "retailer" | "brand-a" | "brand-b") {
  const key = `tillshare.session.${role}`;
  const cached = typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
  if (cached) return cached;
  const { token } = await api<{ token: string }>("/api/session", { method: "POST", body: JSON.stringify({ role }) });
  try {
    window.localStorage.setItem(key, token);
  } catch {}
  return token;
}

export type SaleState =
  | "awaiting_payment"
  | "held"
  | "paying_brand"
  | "brand_paid"
  | "settled"
  | "refunding"
  | "refunded"
  | "expired"
  | "blocked";

export interface PublicSale {
  id: string;
  order: string;
  state: SaleState;
  terminal: boolean;
  product: { sku: string; title: string; detail: string; image: string };
  brand: { id: string; name: string };
  store: { name: string; kind: string; location: string };
  qty: number;
  retail_amount: string;
  brand_amount: string;
  payment_hash: string;
  failure: string | null;
  created_at: number;
  expires_at: number;
  artifacts?: { brand_invoice: string; retailer_invoice: string };
  wallet_payment: { status: string; fee: string | null; created_at: number; updated_at: number } | null;
  timeline?: { at: number; type: string }[];
}

export interface Check {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}
