import { attrs, big, type CkbInvoice, type InvoiceStatus } from "../fiber/rpc.js";
import { decodeTerms } from "./terms.js";

export interface TrustedBrand {
  id: string;
  name: string;
  pubkey: string;
}

export interface CheckInput {
  brandInvoice: CkbInvoice | { error: string };
  retailerInvoice: CkbInvoice | { error: string };
  trustedBrands: TrustedBrand[];
  // Fetched by the verifier directly from the brand, never from the retailer.
  brandStatus: InvoiceStatus | "unreachable";
  now: number;
  minRetailerHoldMs: number;
}

export interface Check {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface Verdict {
  ok: boolean;
  checks: Check[];
  brand?: TrustedBrand;
  terms?: ReturnType<typeof decodeTerms>;
}

export const expiresAt = (inv: CkbInvoice) => Number(big(inv.data.timestamp)) + Number(big(attrs(inv).expiry_time ?? "0xe10")) * 1000;

export function verifyCheckout(input: CheckInput): Verdict {
  const checks: Check[] = [];
  const add = (id: string, label: string, pass: boolean, detail: string) => checks.push({ id, label, pass, detail });

  if ("error" in input.brandInvoice) {
    add("brand-signature", "Brand signature", false, `The brand's authorization failed signature checks: ${input.brandInvoice.error}`);
    return { ok: false, checks };
  }
  if ("error" in input.retailerInvoice) {
    add("retailer-signature", "Store invoice signature", false, `The store invoice failed signature checks: ${input.retailerInvoice.error}`);
    return { ok: false, checks };
  }
  const b = input.brandInvoice;
  const r = input.retailerInvoice;
  const ba = attrs(b);
  const ra = attrs(r);
  const terms = decodeTerms(ba.description);
  // Several pilot brands can share one node key, so the signed brand id picks the brand.
  const brand = input.trustedBrands.find((t) => t.pubkey === ba.payee_public_key && (!terms?.brand || t.id === terms.brand));

  add("brand-signature", "Signed by a known brand", !!brand,
    brand ? `${brand.name} signed this authorization with its Fiber node key` : "The authorization is not signed by any brand in your trusted directory");
  add("terms", "Sale terms present", !!terms, terms ? `Order ${terms.order}` : "The authorization carries no readable sale terms");
  if (!terms || !brand) return { ok: false, checks, brand, terms };

  add("retailer", "Sold by the authorized store", ra.payee_public_key === terms.retailer,
    ra.payee_public_key === terms.retailer ? "The store invoice is signed by the store the brand authorized" : "The store invoice comes from a store the brand did not authorize");
  add("hash", "Payment bound to the brand's authorization", b.data.payment_hash === r.data.payment_hash,
    b.data.payment_hash === r.data.payment_hash
      ? "The store can only collect after the brand's own invoice is paid"
      : "The store invoice uses a different payment secret, so the store could collect without paying the brand");
  const qtyOk = big(terms.unit) * BigInt(terms.qty) === big(terms.retail);
  const amountOk = big(r.amount) === big(terms.retail);
  add("amount", "Price and quantity match", qtyOk && amountOk,
    amountOk && qtyOk ? `${terms.qty} × unit price, as the brand authorized` : "The amount you would pay differs from the brand's authorized price and quantity");
  add("brand-share", "Brand share below the sale price", big(b.amount) > 0n && big(b.amount) <= big(r.amount),
    `The brand receives ${big(b.amount)} of ${big(r.amount)} shannons`);
  const assetOk = !ba.udt_script && !ra.udt_script && terms.asset === "CKB";
  add("asset", "Same asset", assetOk, assetOk ? "Both legs settle in CKB" : "The store invoice settles in a different asset");
  const hashAlgOk = ba.hash_algorithm === ra.hash_algorithm;
  add("hash-algorithm", "Same hash algorithm", hashAlgOk, hashAlgOk ? `${ba.hash_algorithm}` : "The two invoices use different hash algorithms");
  const brandLive = expiresAt(b) > input.now + 60_000;
  const storeLive = expiresAt(r) > input.now + 60_000;
  add("expiry", "Authorization still valid", brandLive && storeLive,
    brandLive && storeLive ? `Valid for ${Math.round((Math.min(expiresAt(b), expiresAt(r)) - input.now) / 60_000)} more minutes` : "The authorization or store invoice has expired");
  // The store holds the payment only until the earlier of the TLC deadline and its own invoice's expiry.
  const hold = Math.min(Number(big(ra.final_htlc_minimum_expiry_delta)), expiresAt(r) - input.now);
  add("hold-window", "Store can always settle safely", hold >= input.minRetailerHoldMs,
    hold >= input.minRetailerHoldMs ? "The store's hold window leaves time to pay the brand and settle on-chain if needed" : "The store's hold window is too short to pay the brand safely");
  add("unused", "Not already sold", input.brandStatus === "Open",
    input.brandStatus === "Open"
      ? "The brand reports this authorization unused"
      : input.brandStatus === "unreachable"
        ? "The brand could not be reached to confirm this authorization is unused"
        : `The brand reports this authorization as ${input.brandStatus}`);

  return { ok: checks.every((c) => c.pass), checks, brand, terms };
}
