import { createHash } from "node:crypto";
import { config } from "../config.js";
import { attrs, big, type FiberNode, type Hex } from "../fiber/rpc.js";
import type { BrandAuthority } from "../brand/authority.js";
import { decodeTerms } from "../domain/terms.js";
import { getSaleByHash, saleEvents } from "../domain/sale.js";
import type { CustomerWallet } from "../wallet/wallet.js";

const sha256 = (h: Hex) => `0x${createHash("sha256").update(Buffer.from(h.slice(2), "hex")).digest("hex")}`;

// Builds the evidence for one sale in three tiers: what anyone can check from signatures and the preimage,
// what the nodes report right now, and what Tillshare's own log asserts.
export async function proofFor(
  hash: Hex,
  deps: { verifier: FiberNode; retailer: FiberNode; wallet: CustomerWallet; brands: Map<string, BrandAuthority> },
) {
  const sale = getSaleByHash(hash);
  if (!sale) return null;
  const brand = deps.brands.get(sale.brand_id)!;
  const parse = async (a: string) => deps.verifier.parseInvoice(a).catch((e: Error) => ({ error: e.message }));
  const [bInv, rInv] = await Promise.all([parse(sale.brand_invoice), parse(sale.retailer_invoice)]);
  const ok = (x: unknown): x is Exclude<typeof bInv, { error: string }> => !!x && !("error" in (x as object));
  const terms = ok(bInv) ? decodeTerms(attrs(bInv).description) : null;

  const signed = {
    verifier_node: deps.verifier.role,
    brand_invoice: ok(bInv)
      ? {
          signature_valid: true,
          payee: attrs(bInv).payee_public_key,
          expected_brand: brand.pubkey,
          payee_is_brand: attrs(bInv).payee_public_key === brand.pubkey,
          amount: big(bInv.amount).toString(),
          payment_hash: bInv.data.payment_hash,
          terms,
        }
      : { signature_valid: false, error: bInv.error },
    retailer_invoice: ok(rInv)
      ? {
          signature_valid: true,
          payee: attrs(rInv).payee_public_key,
          payee_is_authorized_store: !!terms && attrs(rInv).payee_public_key === terms.retailer,
          amount: big(rInv.amount).toString(),
          payment_hash: rInv.data.payment_hash,
        }
      : { signature_valid: false, error: rInv.error },
    preimage: sale.preimage,
    preimage_opens_hash: sale.preimage ? sha256(sale.preimage) === sale.payment_hash : false,
  };

  const live = async <T>(f: () => Promise<T>) => f().catch((e: Error) => ({ error: e.message }));
  const [brandInvoice, storeInvoice, storeLeg, customerLeg] = await Promise.all([
    live(async () => (await brand.node.getInvoice(hash)).status),
    live(async () => (await deps.retailer.getInvoice(hash)).status),
    live(async () => {
      const p = await deps.retailer.getPayment(hash);
      return { status: p.status, fee: big(p.fee).toString(), node_updated_at: Number(big(p.last_updated_at)), preimage_matches: p.payment_preimage === sale.preimage };
    }),
    live(async () => {
      const p = await deps.wallet.node.getPayment(hash);
      return { status: p.status, fee: big(p.fee).toString(), created_at: Number(big(p.created_at)), node_updated_at: Number(big(p.last_updated_at)) };
    }),
  ]);
  const events = saleEvents(sale.id);
  const at = (t: string) => events.find((e) => e.type === t)?.at ?? null;

  return {
    network: config.network,
    sale: {
      order: sale.order_id,
      sku: sale.sku,
      qty: sale.qty,
      state: sale.state,
      retail_amount: sale.retail_amount,
      brand_amount: sale.brand_amount,
      payment_hash: sale.payment_hash,
      failure: sale.failure,
    },
    independently_verifiable: signed,
    node_reported: {
      fetched_at: Date.now(),
      brand_node_invoice: brandInvoice,
      store_node_invoice: storeInvoice,
      store_payment_to_brand: storeLeg,
      customer_payment: customerLeg,
    },
    tillshare_log: {
      held_at: at("held"),
      brand_paid_at: at("brand_paid"),
      settled_at: at("settled"),
      refunded_at: at("refunded"),
      events,
    },
    artifacts: { brand_invoice: sale.brand_invoice, retailer_invoice: sale.retailer_invoice },
  };
}
