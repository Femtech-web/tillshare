import assert from "node:assert/strict";
import { test } from "node:test";
import type { CkbInvoice } from "../src/fiber/rpc.js";
import { encodeTerms, type SaleTerms } from "../src/domain/terms.js";
import { verifyCheckout } from "../src/domain/verify.js";

const BRAND = "03a460e2c30510dd5d0dccb8115fcc17a6ad0ffe88bd7b019ff234b6677ad42722";
const STORE = "03032b99943822e721a651c5a5b9621043017daa9dc3ec81d83215fd2e25121187";
const OTHER = "0253e1c7aef8fd774c558d8d0f664710790c12842f0c0b097655d98d57554888ad";
const HASH = `0x${"ab".repeat(32)}` as const;
const NOW = 1_800_000_000_000;
const HOLD = 40_200_000;

const terms: SaleTerms = { v: 1, order: "TS-TEST01", sku: "HAL-CUP-01", qty: 1, unit: "0x47868c00", retail: "0x47868c00", retailer: STORE, asset: "CKB" };

function inv(o: { payee: string; amount: bigint; hash?: string; description?: string; holdMs?: number; ts?: number; udt?: boolean; expirySec?: number }): CkbInvoice {
  return {
    currency: "Fibt",
    amount: `0x${o.amount.toString(16)}`,
    data: {
      timestamp: `0x${(o.ts ?? NOW - 1000).toString(16)}`,
      payment_hash: (o.hash ?? HASH) as `0x${string}`,
      attrs: [
        ...(o.description ? [{ description: o.description }] : []),
        { expiry_time: `0x${(o.expirySec ?? 86_400).toString(16)}` },
        { final_htlc_minimum_expiry_delta: `0x${(o.holdMs ?? HOLD).toString(16)}` },
        { hash_algorithm: "sha256" },
        { payee_public_key: o.payee },
        ...(o.udt ? [{ udt_script: "0x1234" }] : []),
      ],
    },
  };
}

const genuine = () => ({
  brandInvoice: inv({ payee: BRAND, amount: 900_000_000n, description: encodeTerms(terms), holdMs: 9_600_000, expirySec: 900 }),
  retailerInvoice: inv({ payee: STORE, amount: 1_200_000_000n, expirySec: 86_400 }),
  trustedBrands: [{ id: "brand-a", name: "Halden Ceramics", pubkey: BRAND }],
  brandStatus: "Open" as const,
  now: NOW,
  minRetailerHoldMs: HOLD,
});

const failed = (v: ReturnType<typeof verifyCheckout>) => v.checks.filter((c) => !c.pass).map((c) => c.id);

test("a genuine checkout passes every check", () => {
  const v = verifyCheckout(genuine());
  assert.equal(v.ok, true, JSON.stringify(failed(v)));
});

test("store invoice with a different payment hash is refused (substitution)", () => {
  const v = verifyCheckout({ ...genuine(), retailerInvoice: inv({ payee: STORE, amount: 1_200_000_000n, hash: `0x${"cd".repeat(32)}` }) });
  assert.equal(v.ok, false);
  assert.deepEqual(failed(v), ["hash"]);
});

test("store invoice from an unauthorized store is refused", () => {
  const v = verifyCheckout({ ...genuine(), retailerInvoice: inv({ payee: OTHER, amount: 1_200_000_000n }) });
  assert.deepEqual(failed(v), ["retailer"]);
});

test("altered amount or quantity is refused", () => {
  assert.deepEqual(failed(verifyCheckout({ ...genuine(), retailerInvoice: inv({ payee: STORE, amount: 3_600_000_000n }) })), ["amount"]);
  const qty3 = { ...terms, qty: 3 };
  const v = verifyCheckout({ ...genuine(), brandInvoice: inv({ payee: BRAND, amount: 900_000_000n, description: encodeTerms(qty3), holdMs: 9_600_000 }) });
  assert.ok(failed(v).includes("amount"));
});

test("authorization signed by an untrusted key is refused", () => {
  const v = verifyCheckout({ ...genuine(), brandInvoice: inv({ payee: OTHER, amount: 900_000_000n, description: encodeTerms(terms) }) });
  assert.equal(v.ok, false);
  assert.ok(failed(v).includes("brand-signature"));
});

test("replayed or already-sold authorization is refused", () => {
  for (const s of ["Paid", "Received", "Cancelled", "Expired", "unreachable"] as const) {
    assert.deepEqual(failed(verifyCheckout({ ...genuine(), brandStatus: s })), ["unused"], s);
  }
});

test("expired authorization is refused", () => {
  const v = verifyCheckout({ ...genuine(), now: NOW + 3_600_000 });
  assert.ok(failed(v).includes("expiry"));
});

test("store hold window too short to pay the brand safely is refused", () => {
  const v = verifyCheckout({ ...genuine(), retailerInvoice: inv({ payee: STORE, amount: 1_200_000_000n, holdMs: 3 * 3_600_000 }) });
  assert.deepEqual(failed(v), ["hold-window"]);
});

test("a store invoice that expires before the brand could be paid safely is refused", () => {
  const v = verifyCheckout({ ...genuine(), retailerInvoice: inv({ payee: STORE, amount: 1_200_000_000n, expirySec: 900 }) });
  assert.deepEqual(failed(v), ["hold-window"]);
});

test("different asset is refused", () => {
  const v = verifyCheckout({ ...genuine(), retailerInvoice: inv({ payee: STORE, amount: 1_200_000_000n, udt: true }) });
  assert.ok(failed(v).includes("asset"));
});

test("brand share above the sale price is refused", () => {
  const v = verifyCheckout({ ...genuine(), brandInvoice: inv({ payee: BRAND, amount: 1_500_000_000n, description: encodeTerms(terms), holdMs: 9_600_000 }) });
  assert.ok(failed(v).includes("brand-share"));
});

test("parser rejection of either invoice refuses the checkout", () => {
  assert.equal(verifyCheckout({ ...genuine(), brandInvoice: { error: "invalid checksum" } }).ok, false);
  assert.equal(verifyCheckout({ ...genuine(), retailerInvoice: { error: "InvalidSignature" } }).ok, false);
});

test("missing or malformed terms are refused", () => {
  const v = verifyCheckout({ ...genuine(), brandInvoice: inv({ payee: BRAND, amount: 900_000_000n, description: '{"v":1,"order":"x"}' }) });
  assert.equal(v.ok, false);
  assert.ok(failed(v).includes("terms"));
});
