import { z } from "zod";

// Selling terms signed by the brand. They travel in the description of the brand's own Fiber invoice,
// so the brand node's invoice signature covers them together with amount, hash, expiry and payee key.
export const SaleTermsSchema = z.object({
  v: z.literal(1),
  order: z.string().min(6).max(40),
  brand: z.string().min(1).max(40).optional(),
  sku: z.string().min(1).max(32),
  qty: z.number().int().positive().max(50),
  unit: z.string().regex(/^0x[0-9a-f]+$/),
  retail: z.string().regex(/^0x[0-9a-f]+$/),
  retailer: z.string().regex(/^0[23][0-9a-f]{64}$/),
  asset: z.literal("CKB"),
});

export type SaleTerms = z.infer<typeof SaleTermsSchema>;

export function encodeTerms(t: SaleTerms): string {
  const ordered = Object.fromEntries(Object.entries(t).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify(ordered);
}

export function decodeTerms(description: string | undefined): SaleTerms | null {
  if (!description) return null;
  try {
    const parsed = SaleTermsSchema.safeParse(JSON.parse(description));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
