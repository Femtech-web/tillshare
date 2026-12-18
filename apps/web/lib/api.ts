export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface PilotBrand {
  id: string;
  name: string;
  token: string;
}

const safe = <T,>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

export const pilotBrands = (): PilotBrand[] =>
  typeof window === "undefined" ? [] : safe(() => JSON.parse(window.localStorage.getItem("tillshare.pilot") ?? "[]") as PilotBrand[], []);

export function savePilotBrand(b: PilotBrand) {
  const list = pilotBrands().filter((x) => x.id !== b.id);
  safe(() => window.localStorage.setItem("tillshare.pilot", JSON.stringify([b, ...list])), undefined);
}

export const checkoutToken = (id: string): string | null =>
  typeof window === "undefined" ? null : safe(() => window.localStorage.getItem(`tillshare.checkout.${id}`), null);

export function saveCheckoutToken(id: string, token: string) {
  safe(() => window.localStorage.setItem(`tillshare.checkout.${id}`, token), undefined);
}

export async function api<T>(path: string, init?: RequestInit & { session?: string | null; checkout?: string | null }): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init?.session) headers["x-tillshare-session"] = init.session;
  if (init?.checkout) headers["x-checkout-token"] = init.checkout;
  const pilots = pilotBrands();
  if (pilots.length) headers["x-pilot-sessions"] = pilots.map((p) => p.token).join(",");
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
  | "blocked"
  | "missed";

export interface PublicSale {
  id: string;
  order: string;
  state: SaleState;
  terminal: boolean;
  product: { sku: string; title: string; detail: string; image: string };
  brand: { id: string; name: string; kind?: string };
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
  ledger?: { invoice_amount: string; customer_fee: string | null; brand_receipt: string; store_fee: string; gross_margin: string; net_margin: string; payer: string } | null;
  timeline?: { at: number; type: string }[];
  access_token?: string;
}

export interface Check {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

// Statement downloads need the pilot session header, which a plain link can't send.
export async function downloadCsv(path: string, filename: string, session?: string | null) {
  const pilots = pilotBrands();
  const headers: Record<string, string> = {};
  if (pilots.length) headers["x-pilot-sessions"] = pilots.map((p) => p.token).join(",");
  if (session) headers["x-tillshare-session"] = session;
  const res = await fetch(`${API}${path}`, { headers, cache: "no-store" });
  if (!res.ok) throw new ApiError(`Download failed (${res.status})`, res.status);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}
