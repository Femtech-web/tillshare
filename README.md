<div align="center">

<img src="docs/media/logo.svg" width="84" height="60" alt="Tillshare logo" />

# Tillshare

![Tests](https://img.shields.io/badge/tests-32%20passing-d6f35b)
![Independent check](https://img.shields.io/badge/independent%20check-31%2F31%20from%20public%20CKB%20data-d6f35b)
![Fiber](https://img.shields.io/badge/fnn-v0.10.1%20unmodified-0d2a1f)
![Live](https://img.shields.io/badge/live-CKB%20testnet-0d2a1f)

**Nervos "Show Me the Use Case" Fiber Network Product Hackathon**

</div>

**When a brand's product sells in someone else's store, Tillshare pays the brand its agreed share first. The store can't collect the sale until the brand has been paid, and anyone can check that it happened.**

Consignment runs on trust in the till. A maker leaves stock in a shop; the shop collects every sale and pays the maker later, usually once a month. Until then, the maker is owed money by every shop that carries them. Tillshare puts the maker's share inside the sale itself, using Fiber's hold invoices.

> **What it means for your money.** A shop sells your 12 CKB candle, and your share is 9 CKB. The 9 CKB arrives in your own payment channel in about a third of a second, before the shop can touch the remaining 3. If you can't be paid, the shop can't collect either, and the customer's money goes back. There is no balance owed, no payout date, nothing to chase.

**Watch:** [the 2½-minute demo](https://youtu.be/2GQ6x3NLnXY), recorded on the live app.

**Live:** [the app](https://tillshare-two.vercel.app) · [set up a test brand](https://tillshare-two.vercel.app/pilot) · [make a purchase](https://tillshare-two.vercel.app/shop) · [proof](https://tillshare-two.vercel.app/proof) · [check every number](docs/verify.md) · [research](https://tillshare-two.vercel.app/research)

### What only Tillshare does

- **The store cannot collect first.** Its invoice is locked to the brand's own payment. The secret that unlocks it exists only on the brand's node, and that node releases it only after it has been paid in full. This is enforced by Fiber, not by a promise.
- **The brand signs every sale.** Price, quantity, store, order and the brand's share are in a payment request the brand's node signs. The customer's wallet refuses anything that doesn't match. Five kinds of tampering are refused on testnet.
- **Nothing is marked refunded on a guess.** A sale is called refunded only once the store's node confirms the customer's money has left its channel. An unclear answer from a node leaves the sale waiting, not refunded.
- **The money keeps working.** A brand can pay its own supplier from a sale's proceeds over Fiber, and restock the shop in the same step.
- **Anyone can re-check it.** A script with no keys re-reads a complete batch from public CKB data and Fiber's own invoice code.

## What the evidence shows

Each finding links to its data and to the check that re-reads it.

1. **The brand is paid before the store collects, on every completed sale.** On testnet the brand's own node reports `Paid` for every completed sale. The ledger reads each price and share from the store's and the brand's node and compares them with Tillshare's records: every one matches. [Live proof](https://tillshare-two.vercel.app/proof) · [snapshot](docs/results/testnet/20261218T223330Z) · [how it's read](services/settlement/src/orchestrator/ledger.ts)
2. **A complete sale, checked without trusting us.** Four new nodes, three new channels, one sale, one supplier payment and one checkout that fails on purpose, then the channels close. The closing transactions on CKB show each party's exact gain or cost, and those match the signed invoices to the shannon. [The batch, step by step](#one-sale-checked-on-chain) · [`scripts/verify/verify.py`](scripts/verify/verify.py)
3. **Failures end safely.** Five tampered checkouts were refused before payment. A brand that fails after the customer pays leads to a refund, confirmed by the store's node about 1.2 s after the sale started. An offline brand is refused before payment while other brands keep selling. [Scenarios](https://tillshare-two.vercel.app/proof#scenarios)
4. **A brand holding back its secret doesn't put the customer at risk.** On the live testnet nodes a brand received the store's payment, held its secret for 16.5 minutes and went offline. It then released the secret while disconnected. The customer's payment stayed held throughout, and the store collected once the brand reconnected. [Log](docs/results/testnet/experiments/hold-expiry-20261218.jsonl) · [script](scripts/experiments/hold-expiry.ts)
5. **The last unit can't be sold twice, and the system survives faults.** Two tills raced for one remaining item 8 times on the live service. Every time exactly one got it, the other was turned away before paying, and abandoned units came back after 15 minutes. Tillshare's own engine was also run on real Fiber nodes with faults: the store's payment system stopped mid-sale, a response was lost, and Tillshare restarted. Every sale ended correctly. [Report](docs/results/testnet/experiments/README.md)
6. **Failures are kept, not hidden.** Six earlier scenario runs failed, and each stays in the history with its cause and fix. One mistake of ours was corrected by experiment ([below](#checked-and-attacked)).

### Measured

<!-- measured:start (written by scripts/evidence/readme.py; do not edit by hand) -->
Snapshot [`20261218T223330Z`](docs/results/testnet/20261218T223330Z), read from the live service; the [Proof page](https://tillshare-two.vercel.app/proof) shows today's figures.

| What | Measured |
|---|---|
| Sales completed on testnet, brand confirmed `Paid` on its own node | **62 of 62** |
| Store invoices `Paid` on the store's node · prices matching Tillshare's records · brand shares matching the brand's signed invoice | **62 · 62 · 62** of 62 |
| Item prices · paid to brands · kept by stores after fees | 775.00 CKB · 569.00 CKB · 205.43 CKB |
| Fees: customers (on top of the price) · stores (to pay brands) | 0.775 CKB · 0.569 CKB |
| From the customer's payment being held to the brand paid · to the sale complete (median) | **319 ms · 633 ms** (95th percentile 1025 ms) |
| Refunded, each only after the store's node confirmed the release · expired unpaid | 6 · 9 |
| Scenarios passing on their latest run · earlier failed runs kept | **6 of 6** · 6 |
| Fresh-channel batch, re-checked from public CKB data and signed invoices | **31 of 31** checks pass, including the self-test: 3 checks fail on a falsified copy |
| Automated tests | **39** passing |
<!-- measured:end -->

### Check it yourself

1. **Open [Set up a test brand](https://tillshare-two.vercel.app/pilot)**, with no wallet and no sign-up:
   1. create a brand and list a product;
   2. consign it to the demo store;
   3. pay as the customer.

   Your share arrives before the store collects.
2. **Open [Proof → Checked without trusting us](https://tillshare-two.vercel.app/proof#independent)** and click any of the six channel transactions on the CKB explorer.
3. **Run the verifier** from a clone. It needs no keys or accounts, only Python 3 and, once, a Rust build of Fiber's own invoice decoder:

   ```bash
   cargo build --release --manifest-path tools/invoice-check/Cargo.toml
   python3 scripts/verify/verify.py --tamper
   ```

   The first Rust build takes a few minutes; after that, a run takes about 5 seconds against the public testnet RPC. It prints one line per claim, labelled by what it rests on: public CKB data, signed Fiber artifacts, our nodes' reports, or what we state. It then shows that a falsified copy of the evidence fails.

## For the judges

| Judged on | Where to see it |
|---|---|
| **Completeness** | A working product on testnet. [Pilot onboarding](https://tillshare-two.vercel.app/pilot) runs create brand → list product → consign → sell → see it in both workspaces. Also: [store](https://tillshare-two.vercel.app/store) and [brand](https://tillshare-two.vercel.app/brands/brand-a) workspaces with balances, sales history, statements and invites; supplier payment and restock; [checkout](https://tillshare-two.vercel.app/shop) with live status and a receipt. |
| **User experience** | No crypto words on the main path: "paid first", "held", "refunded", each with what happens next. Details stay one click away: receipts, signatures and node reports. Works on phones. |
| **Relevance to Fiber** | Built on hold invoices that share one payment hash across two payments. Also uses invoice signatures as authorization, `tlc_expiry_limit`, payment reconciliation from the node, multi-hop routing for the supplier, and cooperative closes for public reconciliation. See [every Fiber feature it uses](#every-fiber-feature-it-uses). |
| **Technical soundness** | 39 tests, including fault injection. Refunds only on confirmed release. A [hold-expiry experiment](#checked-and-attacked) on live nodes. A [verifier](scripts/verify/verify.py) over public data that is shown to fail on tampered input. |
| **Market viability** | A documented problem: [Made Cleveland](https://www.news5cleveland.com/news/local-news/former-cleveland-heights-consignment-shop-vendors-say-owner-hasnt-paid-them-in-months) vendors owed up to $1,296.97 each, and brands owed over $10,000 when [Neighborhood Goods](https://www.modernretail.co/operations/as-neighborhood-goods-shuts-down-brands-await-final-payments/) closed. Also a fair [Stripe Connect comparison](docs/research/customer-discovery.md#6-why-a-store-would-say-yes-and-what-it-costs) and a [first-ten-stores plan](#go-to-market). We say plainly that it hasn't been validated with real shops. |
| **Documentation** | This README, [how to check every number](docs/verify.md), [live-node test report](docs/results/testnet/experiments/README.md), [security self-review](docs/security-review.md), [readiness and integration contract](docs/readiness.md), [returns design](docs/design/returns.md), [operations](docs/operations.md), [customer discovery](docs/research/customer-discovery.md), and raw evidence in [`docs/results`](docs/results). |
| **Usefulness** | It removes the money a shop owes its makers, rather than tracking it. Each sale also becomes two or three Fiber payments between businesses that trade again and again. |

## One sale, checked on-chain

Four nodes started for this batch (customer, store, brand, supplier), with three channels and test CKB from the public faucet. The sale used Tillshare's own signed terms and wallet checks.

<!-- batch:start (written by scripts/evidence/readme.py; do not edit by hand) -->
| Step | Evidence | Where |
|---|---|---|
| Customer opens a channel to the store, 200 CKB | [`0xf9c97a…348a`](https://testnet.explorer.nervos.org/transaction/0xf9c97a54706a0ed1fa23649d391cadd5f48674a80f3561f30db0d77e70cb348a) | CKB |
| Store opens channels to the brand and to the supplier, 200 CKB each | [`0x9179ad…a345`](https://testnet.explorer.nervos.org/transaction/0x9179ad440b1f8d69e66f57a1604cfc9d89535e61c09fcec3e661876d8856a345), [`0x05e492…4e26`](https://testnet.explorer.nervos.org/transaction/0x05e492b2b68c6099ca6686c9ebd31500ad279e329b303e4af7721445b4d04e26) | CKB |
| **Sale.** The brand signs its 9.00 CKB share of a 12.00 CKB item; the customer pays; the brand is paid in 537 ms; the store collects | payment hash `0x3c6536b0…`, secret released | Fiber, signed |
| **Supplier.** The brand pays its supplier 5.00 CKB from that share, through the store for a 0.005 CKB fee | payment hash `0xad26bd24…`, secret released | Fiber, signed |
| **Failure.** A second checkout: the customer pays, the brand withdraws, the store's payment is refused, the customer's payment is released | payment hash `0xe16c28e2…`, no secret | Fiber, signed |
| All three channels close cooperatively | [`0xa0f499…f7b5`](https://testnet.explorer.nervos.org/transaction/0xa0f499fe88d538100c1b4c14d4400cf8d9a029362132884b6458a89ae076f7b5), [`0x4e14c2…4abf`](https://testnet.explorer.nervos.org/transaction/0x4e14c2ef205f9a8b257ab539338d1489fbecb10043061a7fb0b23af93aed4abf), [`0x46d0b1…a525`](https://testnet.explorer.nervos.org/transaction/0x46d0b1b493756ccb1717e8125036aaec61bde3004c40d6209a217662e188a525) | CKB |

| Party | Balance change, from the opening and closing transactions | Matches |
|---|---|---|
| Customer | **−12.000 CKB** | one sale; the failed checkout cost nothing |
| Brand | **+3.995 CKB** | its 9.00 CKB share, less 5.00 CKB to its supplier and a 0.005 CKB fee |
| Store | **+3.005 CKB** | its 3.00 CKB margin, plus 0.005 CKB for forwarding |
| Supplier | **+5.000 CKB** | the supplier invoice |
<!-- batch:end -->

**What this proves, and what it doesn't.**
- The closing balances prove each party's totals.
- The signed invoices and the brand's released secret tie those totals to exactly one sale, one supplier payment and no payment for the failed checkout.
- They don't show the order of payments by themselves.
- These four nodes are also ours.
- The link between a node's signing key and its on-chain address is stated by us, because Fiber's signing key isn't its funding key.

Bundle: [`bundle.json`](docs/results/testnet/batch/bundle.json). Verifier output: [`verify-output.txt`](docs/results/testnet/batch/verify-output.txt).

## How it works

1. **The brand authorizes the sale.** Its own Fiber node signs a payment request for its share. Signing also reserves the item.
2. **The store's invoice uses the same payment lock** for the full price.
3. **The customer's wallet checks both signatures and the shared lock**, then pays. The money is **held** at the store, which can't collect it yet.
4. **The store pays the brand first.**
5. **The brand's node releases the secret** once it has received its full share.
6. **Only with that secret can the store collect.**

![How Tillshare settles a sale](docs/media/how-it-works.png)

The engine moves a sale on only on what the store's own node reports ([`engine.ts`](services/settlement/src/orchestrator/engine.ts)):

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

![Tillshare system design](docs/media/system-design.png)

### Every Fiber feature it uses

| Fiber feature | What Tillshare does with it | Where |
|---|---|---|
| Hold invoice (`new_invoice` with `payment_hash`) | The store's invoice reuses the brand's payment hash, so only the brand's secret settles it | `createCheckout` in [`engine.ts`](services/settlement/src/orchestrator/engine.ts) |
| Signed invoice as authorization | The brand's node signs price, quantity, store, order and share in the invoice text | `authorize` in [`authority.ts`](services/settlement/src/brand/authority.ts) |
| `parse_invoice` | The customer's wallet checks both signatures and every term with its own node | [`verify.ts`](services/settlement/src/domain/verify.ts), [`wallet.ts`](services/settlement/src/wallet/wallet.ts) |
| `send_payment` with `tlc_expiry_limit` | Pays the brand within the customer's hold, leaving time to settle on-chain if needed | `onHeld` in [`engine.ts`](services/settlement/src/orchestrator/engine.ts) |
| `send_payment` with `dry_run` (keysend) | Checks the route to the brand before the customer pays | [`liquidity.ts`](services/settlement/src/orchestrator/liquidity.ts) |
| `get_payment` | Every outcome is read back from the node; an unclear error waits instead of guessing | `brandLeg`, `onPayingBrand` |
| `settle_invoice`, `cancel_invoice`, `pending_tlcs` | Collect with the secret; or release the customer and call it refunded only once the held payment has left | `onBrandPaid`, `onRefunding` |
| `get_invoice` | The ledger takes each price and status from the nodes' own invoices | [`ledger.ts`](services/settlement/src/orchestrator/ledger.ts) |
| Multi-hop routing | A brand pays its own supplier from its proceeds | `pay-upstream` in [`server.ts`](services/settlement/src/api/server.ts) |
| Cooperative close (`shutdown_channel`) | Each party's balance reconciled on CKB | [`evidence-batch.ts`](scripts/experiments/evidence-batch.ts) |

**Why Fiber, and why it matters to Fiber.** Linking two payments to one payment hash lets "the store can't collect until the brand is paid" be enforced without an escrow agent. At about 0.1% routing cost, each small sale can settle on its own. Every sale is two Fiber payments and every restock a third, and they recur between the same businesses: steady, two-way channel use rather than one-off transfers.

### When something goes wrong

| Situation | Outcome | Shown |
|---|---|---|
| The brand can't be paid after the customer pays | The store never collects; the customer's payment is released and confirmed | Testnet scenario |
| The brand's node is offline | Refused before the customer pays; other brands keep selling | Testnet scenario |
| A tampered checkout: swapped secret, tripled quantity, replay, impostor brand key, edited terms | The wallet refuses all five | Testnet scenario |
| The brand withdraws after the customer pays | The store's payment is refused; the customer's payment is released | Testnet batch, on-chain |
| A request to the store's node times out or is unclear | The sale waits and asks again; it's never refunded on a guess | Tests |
| The store's payment system goes down after the customer pays | The sale waits instead of refunding, then completes | Testnet, live fault test |
| Tillshare restarts after the brand is paid | The restarted engine collects | Testnet, live fault test |
| Two tills race for the last unit | Exactly one gets it; the other is turned away before paying | Testnet, 8 live rounds |
| The store pays the brand but fails to collect in time | The brand keeps its share; the store bears the loss (`missed`) | Tests |

### Questions you'll ask

**Can't the store just collect without paying the brand?** No. Its invoice can only be settled with the brand's secret, and only the brand's node has it. A store invoice with a different payment hash is refused by the customer's wallet; it's one of the five tampered checkouts.

**Is this just Stripe Connect?** No. Stripe Connect splits a payment, but the platform collects first and transfers later. Tillshare makes collection conditional on the brand being paid, and the brand can verify that without trusting the store. Stripe wins on cards and familiarity ([comparison](docs/research/customer-discovery.md)).

**Do shoppers need a Fiber wallet?** Today, yes. This is the biggest adoption risk, and we say so. The checkout also gives a verify kit for paying from any Fiber node.

**Who pays fees?** On testnet about 0.1% per payment. The customer pays the network fee on top of the price; the store pays its fee to reach the brand out of its margin.

## Checked and attacked

- **39 automated tests** (`pnpm test`):
  - checkout verification against substituted, altered, expired, replayed and untrusted-key invoices, and store invoices that would expire too soon;
  - the sale state machine (a refund is impossible once the brand is paid);
  - engine fault injection: ambiguous send errors, an unreachable node, refunds only after release, a late brand success, missed collection, the last unit racing, an orphaned reservation, and the brand payment bounded by the hold;
  - ledger cross-checks that can fail;
  - supplier payments: two at once can't overspend, the fee cap is reserved, an invoice is never paid or restocked twice, and an unclear send is settled from the node;
  - statement exports that can't run as spreadsheet formulas;
  - paginated sales search.
- **A wrong prediction, corrected by experiment.** Reading the fnn source, we expected a store invoice expiring after 15 minutes to cut a customer's hold short. The experiment on the live nodes showed it doesn't: once the invoice has received the payment, fnn ignores that timeout ("When invoice is marked as received, we ignore the hold TLC timeout"). Store invoices now last 24 hours anyway, with unpaid checkouts cancelled at 15 minutes, so safety doesn't rest on that special case.
- **A figure that couldn't fail, replaced.** An earlier "prices equal brand shares plus margin" line was true by construction, because the margin was derived from it. It now compares Tillshare's records with the store's and the brand's own invoices.
- **The verifier is tested against itself.** `--tamper` changes the brand's share in a copy of the evidence and confirms the checks fail. `--corrupted docs/results/testnet/batch/corrupted` rejects all seven deliberately corrupted bundles, each by the check it targets.
- **A self-review, not an audit.** Each risk area (shared secret, expiry, replay, races, duplicates, crashes, refunds, liquidity, supplier payments, exports, operator actions) is listed with what stops it and the evidence: [`docs/security-review.md`](docs/security-review.md).

## What you still trust

- **Every node is ours.** That includes the demo brands, the shared pilot node for brands created by visitors, the demo customer wallet and the verifier batch's four nodes. A brand running its own node removes this. What an outside brand or customer would need, and why it isn't done yet: [`docs/independent-participant.md`](docs/independent-participant.md).
- **Testnet only.** Test CKB, fictional demo businesses, workspaces signed with browser tokens rather than accounts, and no audit.

## Mainnet

Not before the deadline, by choice. The primitives above behave the same in fnn v0.10.1 on mainnet; only the invoice currency (`Fibb`) and the contract addresses differ.

**One operator-run mainnet loop needs about 900 CKB locked in three channels**, about 1,400 CKB with wallet margins. Nearly all of it comes back when the channels close, and fees are under 1 CKB. Each opener funds 200 CKB, because a node auto-accepts a channel only if the opener can spend at least 100 CKB beyond its own 100 CKB reserve. We learned that on testnet when a 150 CKB channel was refused.

Before that loop:
- a mainnet configuration mode;
- new keys with offline backups;
- `store_sync_writes` on and RPC kept local;
- a dress rehearsal, which the batch above now is.

## Go to market

Tillshare grows through relationships that already exist. A maker who consigns to several shops brings Tillshare to each one, through the store's invite link or their own pilot brand.

**The first ten stores** are shops that publish their consignment terms: split, payout schedule, stock limits. Each is offered one shelf for one month beside its existing till. We measure settlement time, hours spent on payouts, and how many makers accept an invite. The business model is a per-sale fee to the store, or a monthly fee per brand relationship.

We have researched the problem from public reports and shop terms. **We haven't interviewed shops or makers or run a pilot with real businesses yet**, and nothing here claims otherwise ([customer discovery](docs/research/customer-discovery.md)).

## Limits

- **Sales outside a verified checkout aren't protected.** That includes cash, or an invoice that skips the wallet's checks.
- **The store's collection window.** After paying the brand, the store must collect before the customer's payment expires (about 16 hours here), or it bears the loss.
- **Brands need an always-online node.** An offline brand's sales pause.
- **Channel capacity caps concurrency.** A store can have only as many brand payments in flight as its channel can fund.
- **Route avoidance after a failure.** After a failed payment, a Fiber node avoids that route for about 30 minutes.
- **No returns after a sale completes.** That's a separate process with new payments, [designed but not built](docs/design/returns.md). No stablecoin yet either.
- **Production gaps** (accounts, a POS integration contract, stablecoins, key management, audits), each marked as blocking or not: [`docs/readiness.md`](docs/readiness.md).

## Roadmap

1. **Validation.** Conversations with makers and shop owners, then one shop trialling one shelf.
2. **Brand-run nodes.** Brands run their own node or a hosted one they control, and publish their own keys.
3. **Mainnet loop.** The operator-run loop above, published with the same verifier.
4. **Stablecoin sales and returns.** Stablecoin sales, with the asset bound in the signed terms, and a brand-approved returns flow.
5. **Working alongside existing tills (proposed, not built).** A store keeps its POS. Mapped products are sent through Tillshare's protected checkout, and signed webhooks report verified sales and stock back ([contract](docs/readiness.md#integration-contract-proposed)).
6. **Withdrawing to a bank in naira (under investigation, not built).** Pulse by Shiga can pay naira out from USDT/USDC. No route yet exists from value on Fiber to those assets, so there's no payout feature ([feasibility](docs/design/ngn-payouts.md)).

## Run it yourself

```bash
pnpm install
pnpm test                              # 39 tests
pnpm dev:api                           # settlement service; needs Fiber nodes, see docs/operations.md
pnpm dev:web                           # NEXT_PUBLIC_API_URL=http://localhost:8787
python3 scripts/evidence/readme.py     # rewrite this README's measured sections from docs/results
```

| Path | What |
|---|---|
| `services/settlement` | Settlement service (TypeScript, Hono, SQLite): Fiber RPC client, checkout verification, state machine, engine, ledger, brand authority, customer wallet, API |
| `apps/web` | The product (Next.js, Tailwind): landing, pilot onboarding, store and brand workspaces, checkout, proof, research |
| `scripts/verify`, `tools/invoice-check` | Independent verifier over public CKB data, and Fiber's own invoice decoder (`fiber-types` v0.10.1) |
| `scripts/experiments` | Hold-expiry experiment and the fresh-channel batch |
| `docs/results` | Devnet feasibility, testnet snapshots, the batch, experiment logs |
| `docs/research` | Customer discovery |
| `infra/testnet` | fnn configuration and the supervisor for the testnet nodes |

## Contact

Built by Femtech: [GitHub](https://github.com/Femtech-web) · bossfemzy10@gmail.com
