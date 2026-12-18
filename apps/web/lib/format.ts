// Amounts always show two decimals and fees three, so figures line up and nothing is hidden by rounding.
export function ckb(shannons: string | number | bigint | null | undefined, digits = 2) {
  if (shannons === null || shannons === undefined) return "—";
  const n = Number(BigInt(shannons)) / 1e8;
  return `${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })} CKB`;
}

export const ckbFee = (shannons: string | number | bigint | null | undefined) => ckb(shannons, 3);

export function ckbNumber(shannons: string | number | bigint | null | undefined) {
  if (shannons === null || shannons === undefined) return 0;
  return Number(BigInt(shannons)) / 1e8;
}

export function short(hex: string | null | undefined, head = 8, tail = 6) {
  if (!hex) return "—";
  return hex.length <= head + tail + 1 ? hex : `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export function ms(n: number | null | undefined) {
  if (n === null || n === undefined) return "—";
  return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`;
}

export function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export const STATE_COPY: Record<string, { label: string; tone: "neutral" | "pending" | "good" | "bad" }> = {
  awaiting_payment: { label: "Waiting for payment", tone: "neutral" },
  held: { label: "Payment held", tone: "pending" },
  paying_brand: { label: "Paying the brand", tone: "pending" },
  brand_paid: { label: "Brand paid, collecting", tone: "pending" },
  settled: { label: "Complete", tone: "good" },
  refunding: { label: "Refunding", tone: "pending" },
  refunded: { label: "Refunded", tone: "bad" },
  expired: { label: "Expired unpaid", tone: "neutral" },
  blocked: { label: "Stopped before payment", tone: "bad" },
  missed: { label: "Store missed collection", tone: "bad" },
};
