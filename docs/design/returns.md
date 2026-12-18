# Returns after a completed sale (design, not implemented)

**Status:** a documented limitation. Tillshare handles a payment that fails **before** the sale completes: the store never collects, and the customer's held payment is released. It does **not** handle a customer returning an item after the sale completed. By then the brand has been paid and the store has collected, and a completed Fiber payment can't be undone. A return is a new business process with new payments.

## Principles

1. **The original sale is never edited.** A return is a separate record linked to the sale. Both stay in the ledger.
2. **Each party refunds only what it received.** The brand returns at most its share; the store returns at most its margin. Fees already paid aren't recoverable from the network, and the agreement must say who bears them.
3. **Stock comes back only when the item does.** Inventory is restored when the store accepts the item back in sellable condition, not when a refund is requested.
4. **The brand can consent or dispute.** A consigned item belongs to the brand until sold. The brand must agree to take back its share, or dispute it, within an agreed window.
5. **Refunds are new payments.** The store pays the customer, and the brand pays the store its share of the refund, over Fiber like any other payment. Tillshare never moves anyone's money on their behalf.

## States

```
requested ──(store inspects)──▶ accepted ──(brand consents)──▶ refunding ──▶ refunded
    │                              │                               │
    └──▶ rejected                  └──(brand disputes)──▶ disputed  └──▶ refund_failed (retry or escalate)
```

| State | Meaning | Who acts |
|---|---|---|
| `requested` | The customer asks to return an item from a completed sale, within the store's return window | Customer, at the store |
| `accepted` / `rejected` | The store inspects the item and records its condition: resellable, damaged, or missing parts | Store |
| `brand_consented` / `disputed` | The brand agrees to return its share of the refund, or disputes it (for example, damage after sale) | Brand |
| `refunding` | Two new payments: the store refunds the customer the agreed amount; the brand pays the store its agreed part | Store, brand |
| `refunded` | Both payments confirmed by the nodes; stock restored if the item is resellable | Tillshare records |
| `refund_failed` | A payment failed (no route, not enough balance). The return stays open and is retried; nothing is marked refunded until the nodes confirm it | Tillshare records, operator follows up |

## Money rules

For a sale of price `P`, brand share `B` and store margin `M = P − B`, with a refund of `R ≤ P`:
- **Full refund of a resellable item** (`R = P`): the brand returns `B`, the store returns `M`, and the customer gets `P` back. The unit returns to consignment.
- **Partial refund, for example for damage** (`R < P`): split in proportion (`B·R/P` and `M·R/P`) unless the agreement says otherwise. The unit isn't restocked if it's damaged.
- **Return shipping and handling:** a separate line, charged to whoever the agreement names. It's never taken silently from the brand's share.
- **Insufficient balance:** if the brand has already spent its proceeds, its part stays as an amount owed by the brand to the store, visible to both. This is the one place a balance can be owed, and it's explicit.

## Ledger

A return adds rows; it never changes the sale's row:

| Record | Fields |
|---|---|
| Return | `return_id`, `sale_id`, requested and accepted times, condition, `R`, split, status |
| Customer refund payment | Payment hash, amount, node status, fee |
| Brand-to-store payment | Payment hash, amount, node status, fee |
| Stock movement | `+1` only on acceptance of a resellable item |

Statements show the sale and the return as separate lines. The brand's net for the period is shares received minus returns paid.

## Why it isn't built yet

Each step adds a party's consent and two new payments that can fail independently. Shipping it without the dispute and failure paths would recreate the "who owes whom" problem Tillshare exists to remove. It's next after brand-run nodes on the [roadmap](../../README.md#roadmap).
