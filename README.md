<div align="center">

<img src="docs/media/logo.svg" width="84" height="60" alt="Tillshare logo" />

# Tillshare

**Consignment checkout on Fiber Network.** A brand's products sell in someone else's store, and the brand's agreed share is paid first.

### Your products may sit in someone else's store. Your money shouldn't have to.
**The store can collect a sale only with a secret the brand's node releases after it has been paid.**

[Live app](https://tillshare-two.vercel.app) · [Set up a test brand](https://tillshare-two.vercel.app/pilot) · [Make a live purchase](https://tillshare-two.vercel.app/shop) · [Proof](https://tillshare-two.vercel.app/proof) · [Check it without trusting us](https://tillshare-two.vercel.app/proof#independent) · [Research](https://tillshare-two.vercel.app/research)

![Tests](https://img.shields.io/badge/tests-32%20passing-d6f35b)
![Independent check](https://img.shields.io/badge/independent%20check-31%2F31%20from%20public%20CKB%20data-d6f35b)
![Fiber](https://img.shields.io/badge/fnn-v0.10.1%20unmodified-0d2a1f)
![Network](https://img.shields.io/badge/network-CKB%20testnet-0d2a1f)

**Nervos "Show Me the Use Case" Fiber Network Product Hackathon**

</div>

Fiber is meant for real commerce: instant, low-cost payments between businesses that already trade with each other. Its hold invoices let a payment wait for a condition before it completes. **Tillshare uses that to fix a problem consignment has always had: the store collects the money, and the maker waits to be paid.**

In consignment, a maker leaves stock with a shop that sells it on their behalf. The shop collects every sale and pays the maker later, usually once a month, often on a 60/40 split. Until then, the maker is owed money by every shop that carries them, and it goes wrong in public:
- **Made Cleveland.** Vendors could see their items selling but weren't paid for months. They were owed $500 to $1,296.97 each and filed seven small-claims cases ([News 5 Cleveland](https://www.news5cleveland.com/news/local-news/former-cleveland-heights-consignment-shop-vendors-say-owner-hasnt-paid-them-in-months)).
- **Neighborhood Goods.** When this multi-brand store closed in January 2024, brands said they were owed thousands, one more than $10,000 ([Modern Retail](https://www.modernretail.co/operations/as-neighborhood-goods-shuts-down-brands-await-final-payments/)).

Consignment software tracks what is owed. Card platforms such as Stripe Connect split payments, but the platform still collects first and pays out later. ([Research and sources](docs/research/customer-discovery.md).)

**Tillshare removes the owing. The brand is paid inside the sale, before the store can collect, and both sides can prove it.**

1. **The brand authorizes the sale.** Its own Fiber node signs an invoice for its share. The price, quantity, store and order are in the signed text, and signing reserves the item.
2. **The store's invoice uses the same payment lock** for the full price.
3. **The customer's wallet checks both signatures and the shared lock** before paying. The payment is then **held** at the store; the store can't collect it yet.
4. **The store pays the brand its share first.**
5. **The brand's node releases the secret** only after it has received the full signed amount.
6. **Only with that secret can the store collect** the customer's payment.

If the brand can't be paid, the secret is never released: the store can't collect, and the customer's payment is released back.

The rule that protects the brand is in the settlement engine ([`engine.ts`](services/settlement/src/orchestrator/engine.ts)). A sale moves on only on what the store's own node reports, never on a guess:

```ts
const leg = await this.brandLeg(s.payment_hash);
if (leg.kind === "unknown") return null; // stay put: the payment may still be in flight
// ...
if (p.status === "Success" && p.payment_preimage) {
  if (sha256(p.payment_preimage) !== s.payment_hash) throw new Error("preimage does not open the payment hash");
  return transition(s, "brand_paid", { preimage: p.payment_preimage }, { /* ... */ });
}
if (p.status === "Failed") {
  return transition(s, "refunding", { failure: `Brand payment failed: ${p.failed_error ?? "unknown"}` });
}
```

It runs on public CKB testnet today, on unmodified Fiber v0.10.1 nodes. Figures as of 18 Dec 2026; [live figures](https://tillshare-two.vercel.app/proof):
- **44 sales completed, 44 of 44 confirmed `Paid` on the brand's own node**, with a median of 661 ms from the customer's payment being held to the sale completing.
- **6 sales refunded**, each marked refunded only after the store's node confirmed the money was released.
- **Six scenarios pass**, including tampered checkouts, a brand failing after the customer pays, and a brand offline. All 6 earlier failed runs are kept and explained.
- **A brand pays its supplier from its proceeds**, then restocks the shop in the same step.
- **A fresh batch, opened and closed on-chain, re-checks to the shannon from public CKB data** (below).

## For judges

**Check the brand-first promise without trusting us**, from a clone, with no account and no key:

```bash
cargo build --release --manifest-path tools/invoice-check/Cargo.toml   # once: Fiber's own invoice decoder, v0.10.1
python3 scripts/verify/verify.py --tamper                                # Python 3 standard library only
```

It reads a published evidence batch and re-checks it against public CKB testnet data and Fiber's own invoice code. The batch had four new nodes and three new channels, carrying one sale, one supplier payment and one checkout that fails on purpose, before the channels closed. It prints one line per claim, labelled by what it rests on:

| Party | Change in its channels, from the opening and closing transactions on CKB | What the signed invoices say |
|---|---|---|
| Customer | **−12.000 CKB** | one 12.00 CKB sale; the failed checkout cost nothing |
| Brand | **+3.995 CKB** | 9.00 CKB share received, 5.00 CKB paid to its supplier, 0.005 CKB fee |
| Store | **+3.005 CKB** | 3.00 CKB margin, plus 0.005 CKB for forwarding the supplier payment |
| Supplier | **+5.000 CKB** | the supplier invoice |

**31 of 31 checks pass, and a copy of the evidence with the brand's share changed is rejected.** The closing balances prove each party's totals. The signatures and the brand's released secret tie those totals to exactly this one sale, one supplier payment and no payment for the failed checkout. They don't show the order of payments by themselves, and these four nodes are also ours. ([Bundle](apps/web/public/evidence/batch-20261218/bundle.json), [output](docs/results/testnet/batch/verify-output.txt), [the six transactions on the explorer](https://tillshare-two.vercel.app/proof#independent).)

**Five minutes, no wallet:**
1. **[Set up a test brand](https://tillshare-two.vercel.app/pilot):** list a product, consign it to the demo store, sell it, and watch your share arrive before the store collects.
2. **[Proof](https://tillshare-two.vercel.app/proof):** completed sales, where the money went, six scenarios with expected and actual outcomes, and every failed run.
3. **[Any sale's receipt](https://tillshare-two.vercel.app/store#activity):** open a sale in the store's history, then its proof. The proof checks the brand's signature and the released secret.

## How it works

![How Tillshare settles a sale](docs/media/how-it-works.png)

![Tillshare system design](docs/media/system-design.png)

What happens when something goes wrong:

| Situation | Outcome | Shown |
|---|---|---|
| The brand can't be paid after the customer pays | The store never collects; the customer's payment is released, and the sale is marked refunded only once the store's node confirms it | On testnet, in a scenario |
| The brand's node is offline | The checkout is refused before the customer pays; other brands keep selling | On testnet, in a scenario |
| A checkout is tampered with (swapped secret, tripled quantity, replay, impostor brand key, edited terms) | The wallet refuses all five | On testnet, in a scenario |
| A request to the store's node times out or is ambiguous | The sale waits and asks the node; it's never refunded on a guess | Automated tests |
| The store pays the brand but fails to collect in time | The brand keeps its share and the store bears the loss (`missed`) | Automated tests |
| The brand delays its secret 16.5 minutes and briefly goes offline | The customer's held payment stays safe and the store collects afterwards | On testnet ([log](docs/results/testnet/experiments/hold-expiry-20261218.jsonl)) |

## What it uses on Fiber

| Fiber feature | Tillshare's use |
|---|---|
| Hold invoices (`new_invoice` with `payment_hash`) | The store's invoice reuses the brand's payment hash, so it can only be settled with the brand's secret |
| `settle_invoice`, `cancel_invoice` | Collect with the released secret, or release the customer's payment |
| `send_payment` with `tlc_expiry_limit`, `dry_run` | Pay the brand within the customer's hold window; check the route before the customer pays |
| `get_payment`, `get_invoice`, `list_channels` (`pending_tlcs`) | Every state change is read back from the node; refunds wait until the held payment has left the channel |
| `parse_invoice` and invoice signatures | The customer's wallet verifies the brand's signed terms with its own node |
| Multi-hop routing | A brand pays its own supplier from its proceeds |
| Cooperative channel close | The independent check reconciles each party's closing balance on CKB |

**Why Fiber, and why it matters to Fiber.** Linking two payments to one payment hash is what lets "the store can't collect until the brand is paid" be enforced without an escrow agent. Routing costs about 0.1% of the amount, so each small sale can settle on its own. Every sale is two Fiber payments and every restock a third, and they recur between the same businesses: steady, two-way channel use rather than one-off transfers.

## Checked and attacked

- **32 automated tests** (`pnpm test`). They cover:
  - checkout verification against substituted, altered, expired, replayed and untrusted-key invoices;
  - the sale state machine, including that a refund is impossible once the brand is paid;
  - engine fault injection: ambiguous send errors, an unreachable node, refunds only after the held payment has left, a late brand success, missed collection, a race for the last unit, and an orphaned reservation;
  - ledger cross-checks;
  - paginated sales search.
- **Failures are kept.** The six earlier failed scenario runs stay in the history, each with its cause and fix, on [/proof](https://tillshare-two.vercel.app/proof#scenarios).
- **Self-correction.** An assessment on 18 Dec predicted, from the fnn source, that a store invoice expiring after 15 minutes would cut short the hold on a customer's payment. The real-node experiment showed it doesn't: fnn ignores that timeout once an invoice is received. Store invoices now last 24 hours anyway, with checkouts cancelled at 15 minutes, so safety doesn't depend on that special case.
- **Figures that can fail.** The ledger reads each price and status from the store's and the brand's own invoices and compares them with Tillshare's records: 44 of 44 match.

## What you still trust

- **Every node is ours.** That includes the demo brands, the shared pilot node for visitor-created brands, the demo customer wallet and the verifier batch's four nodes. A brand running its own node is the step that removes this.
- **The link between a node's identity and its on-chain address is stated by us.** Fiber's invoice-signing key isn't the key that funds channels, so the verifier labels this "declared".
- **Testnet only.** Test CKB, fictional demo businesses, workspaces signed with browser tokens rather than accounts, and no audit.

## Mainnet

Not before the deadline, by choice. Every primitive above is the same in fnn v0.10.1 on mainnet; only the invoice currency (`Fibb`) and the contract addresses differ.

**One operator-run mainnet loop needs about 900 CKB locked in three channels**, about 1,400 CKB with wallet margins. Nearly all of it comes back when the channels close; fees are under 1 CKB. A node auto-accepts a channel only if the opener can spend at least 100 CKB beyond its own 100 CKB reserve, so each opener funds 200 CKB.

Before that loop:
- a mainnet configuration mode;
- separate keys with offline backups;
- `store_sync_writes` on and RPC kept local;
- a testnet dress rehearsal with closes, which this batch now is.

## Go to market: the first ten stores

Tillshare grows through relationships that already exist. A maker who consigns to several shops brings Tillshare to each of them, using the store's invite link or their own pilot brand.

The first targets are shops that publish their consignment terms (split, payout schedule, stock limits). The offer is one shelf for one month, run beside the existing till, measuring settlement time, hours spent on payouts, and how many makers accept an invite.

The business model is a per-sale fee to the store, or a monthly fee per brand relationship. We have researched the problem; **we haven't interviewed shops or makers or run a pilot with real businesses yet**, and nothing here claims we have. See [customer discovery](docs/research/customer-discovery.md).

## Limits

- **Sales outside a verified checkout aren't protected.** That includes cash, or an invoice that skips the wallet's checks.
- **Payment-expiry window.** After paying the brand, the store must collect before the customer's payment expires (about 16 hours here), or it bears the loss.
- **Brands need an always-online node.** An offline brand's sales pause.
- **Channel capacity caps concurrency.** A store can only have as many brand payments in flight as its channel can fund.
- **Route avoidance after a failure.** After a failed payment, a Fiber node avoids that route for about 30 minutes.
- **No returns after a sale completes**, and no stablecoin yet.

## Roadmap

1. **Validation.** Conversations with makers and shop owners, then one shop trialling one shelf.
2. **Brand-run nodes.** Brands run their own node or a hosted one they control, and publish their own keys.
3. **Mainnet loop.** The operator-run loop above, published with the same verifier.
4. **Stablecoin sales and returns.** Stablecoin sales, with the asset bound in the signed terms, and a brand-approved returns flow.

## Run it from source

```bash
pnpm install
pnpm test        # 32 tests
pnpm dev:api     # settlement service; needs Fiber nodes, see docs/operations.md
pnpm dev:web     # NEXT_PUBLIC_API_URL=http://localhost:8787
```

[`docs/operations.md`](docs/operations.md) covers running the nodes, deploying, archiving evidence and re-running the evidence batch.

## Repository

| Path | What |
|---|---|
| `services/settlement` | Settlement service (TypeScript, Hono, SQLite): Fiber RPC client, checkout verification, sale state machine, engine, ledger, brand authority, customer wallet, API |
| `apps/web` | The product (Next.js, Tailwind): landing, pilot onboarding, store and brand workspaces, checkout, proof, research |
| `scripts/verify` | Independent verifier over public CKB data |
| `tools/invoice-check` | Fiber invoice decoder built on Fiber's own `fiber-types` v0.10.1 |
| `scripts/experiments` | The hold-expiry experiment and the fresh-channel evidence batch |
| `docs/results` | Devnet feasibility, testnet snapshots, the evidence batch, experiment logs |
| `docs/research` | Customer discovery |
| `infra/testnet` | fnn configuration and the supervisor for the testnet nodes |

## Contact

Built by Femtech: [GitHub](https://github.com/Femtech-web) · bossfemzy10@gmail.com
