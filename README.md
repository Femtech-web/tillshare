# Tillshare

**Your products may sit in someone else's store. Your money shouldn't have to.**

Tillshare is a consignment checkout on [Fiber Network](https://github.com/nervosnetwork/fiber). When an independent brand's product sells in someone else's store, the brand's share reaches the brand **before the store can collect the sale**: no monthly payout run, no balance owed, nothing to chase if the store closes.

- **Product:** https://tillshare.vercel.app
  - `/pilot` sets up your own testnet brand;
  - `/shop` makes a live purchase;
  - `/store` and `/brands/brand-a` are the workspaces;
  - `/proof` has the evidence;
  - `/research` has the market evidence.
- **Settlement API and live node state:** https://tillshare-api.fly.dev/api/network
- **Nodes:** seven unmodified `fnn` v0.10.1 nodes on **public CKB testnet**: hub, store, two demo brands, a supplier, a demo customer wallet, and a shared pilot node.

> Everything runs on CKB testnet with test CKB. The demo store, brands and supplier are fictional businesses whose nodes we operate. Pilot brands are created by visitors and persist, but they share Tillshare's pilot node rather than running their own. Workspaces use signed browser tokens, not production authentication.

## The problem

In consignment the store collects the whole sale and pays the maker later, usually monthly. Until then the maker is an unsecured creditor of the store. When payouts slip or a store closes, makers are left chasing money for goods that already sold:
- Made Cleveland vendors owed $500 to $1,296.97, with seven small-claims cases ([News 5 Cleveland](https://www.news5cleveland.com/news/local-news/former-cleveland-heights-consignment-shop-vendors-say-owner-hasnt-paid-them-in-months));
- brands owed thousands when Neighborhood Goods closed ([Modern Retail](https://www.modernretail.co/operations/as-neighborhood-goods-shuts-down-brands-await-final-payments/)).

Consignment software tracks what is owed. It doesn't remove the owing. See [`docs/research/customer-discovery.md`](docs/research/customer-discovery.md) for the full write-up: sources, composite personas, journeys, problem-to-feature mapping, the first-ten-stores plan, and what is researched versus validated.

## How it works

1. **The brand signs the sale.** The brand's own Fiber node issues an invoice for its share. Price, quantity, authorized store, order and brand id travel in the invoice description, so the node's signature covers them. Signing also reserves a unit of stock, atomically.
2. **The store issues its invoice with the same payment lock** (the brand's payment hash) for the full price.
3. **The customer's wallet checks both** with its own node before paying:
   - the brand's signature against a pinned key;
   - the store's identity;
   - the shared lock;
   - price and quantity;
   - expiry;
   - that the authorization is unused;
   - capacity.

   The money is then **held** at the store.
4. **The store pays the brand first**, under the same lock.
5. **The brand's node releases the secret** only after receiving its full signed amount.
6. **Only then can the store collect** the customer's payment with that secret.

![How Tillshare settles a sale](docs/media/how-it-works.png)

If the brand can't be paid, the secret is never released: the store can't collect, and the customer's held payment is released.

## The product

- **Pilot onboarding (`/pilot`).** It runs in five steps:
  1. create a brand;
  2. list a product with its price and your share;
  3. consign it to Common Room;
  4. ring it up as a protected checkout and pay it as the customer;
  5. see the same sale in the brand's workspace and the store's.

  Pilot brands persist on testnet, are private to the browser that created them, and can join through a store's invite link.
- **Store workspace.**
  - Net margin, money paid to brands, and capacity, each labelled as a running total, a balance now, or capacity. All reconciled from the nodes.
  - Selling consigned stock, with a QR checkout link that carries the right to pay.
  - A needs-attention queue that says what happens next for each interrupted sale.
  - Per-brand vendor table with CSV statements and invite links.
  - Sales history with server-side search, status filters, sorting and page size (`/api/retailer/sales`). The filters live in the URL, so a view can be shared, and each sale opens a receipt panel.
- **Brand workspace.**
  - Spendable balance from its own node, plus inventory with sold and held counts.
  - The same paginated sales history (`/api/brands/:id/sales`), its stores, and a CSV statement.
  - **Pay supplier and restock**: pay the brand's supplier from sale proceeds over Fiber, then put the units back on consignment.
- **Checkout.**
  - Shows the split as hang-tags and runs the wallet's checks.
  - Updates live, even when paid from another wallet.
  - Gives a verify kit for paying with your own Fiber node.
  - Ends with a receipt of item price, network fee, brand receipt, store margin and the store's routing fee.

## What is guaranteed, and what is not

Enforced by the payment itself, for sales made through a verified checkout:

- The store can't settle the customer's payment without the brand's secret (`settle_invoice` rejects any other preimage).
- The brand's node refuses less than the signed amount, so a short payment never releases the secret.
- Once the store knows the secret, `fnn` refuses to cancel the customer's payment: the sale can only complete.

Recovery outcomes the engine records explicitly:

| Outcome | When |
|---|---|
| `settled` | Brand paid, then the store collected |
| `refunded` | The brand leg failed or never started, and the store's node no longer holds the customer's payment. Declared only after the node confirms the release. |
| `missed` | The brand was paid but the customer's payment expired before the store collected. The store bears the loss. |
| `paying_brand` (unresolved) | The store's node can't be reached. The sale waits rather than guessing, and is listed under "Needs attention". |

An ambiguous `send_payment` error is never treated as a failure. The engine asks the node (`get_payment`) and follows its answer, including turning a refund request back into settlement if the brand leg actually succeeded.

Not guaranteed:

- **Sales outside a verified checkout.** A store can still take cash, or show an invoice that skips the checks.
- **Store expiry exposure.** After paying the brand, the store must collect before the customer's payment expires (about 16 h with our settings).
- **Offline brands.** A brand needs an always-online node; offline brands are refused before customer money moves.
- **Testnet, custody and auth.** Every node is ours. The demo wallet is custodial. The brand directory is ours. Pilot balances are sub-ledgers on the shared pilot node. Sessions are browser tokens.

## Evidence

The **Proof** page labels every fact by who you must trust:
- *anyone can check*: signatures and the preimage;
- *reported by a node*;
- *on CKB testnet*: channel funding transactions;
- *Tillshare's own log*.

Every sale has its own proof page and a JSON proof at `/api/proof/<payment_hash>`, so the evidence is reachable without the repository.

**Reconciled ledger** (snapshot [`docs/results/testnet/20261218T162913Z`](docs/results/testnet/20261218T162913Z/)). After each settlement Tillshare reads the outcome back from the nodes:

| | 41 settled sales |
|---|---|
| Invoice amounts | 542 CKB |
| Received by brands (brand-node invoices `Paid`) | 402 CKB, 41 of 41 confirmed |
| Store gross margin | 140 CKB |
| Store routing fees to pay brands | 0.402 CKB |
| Store net margin | 139.598 CKB |
| Customer routing fees, on top of the price | 0.542 CKB |
| Hold → brand paid / → settled (median) | 335 ms / 661 ms |

An earlier review found the customer fee shown as 0.036 CKB against 0.300 CKB on the nodes. The old figure summed fees recorded when payments were sent, before they finished. All money figures now come from node-reconciled ledger rows. "Most sales in flight at once" (5) is an **observed** maximum, not a throughput benchmark.

**Scenarios.** Three are public (protected sale, tampered checkouts, brand pays supplier). Three are operator-run because they take a brand offline or use the store's capacity (brand fails after payment, one brand offline, five at once); their latest evidence is shown. Every run is kept, failures included, and the archive explains each one:

| Scenario | What must happen |
|---|---|
| Protected sale | Brand paid, then store settles |
| Tampered checkouts | Five manipulations refused, then a genuine checkout pays |
| Brand fails after payment | The store's payment to the brand fails; the customer's payment is released and verified |
| One brand offline | Its sale is refused before money moves; the other brand keeps selling |
| Brand pays its supplier | A brand pays its supplier from proceeds, freeing receiving capacity |
| Five sales at once | Concurrent sales from one store channel |

Failures kept in the record:
- **Route-limit memory:** a pre-check stop and two burst failures, both after the outage test.
- **Stale balance read:** one supplier-payment run.
- **Release check (18 Dec):** two outage runs that stayed `refunding`. `fnn` keeps an acknowledged TLC removal listed as `RemoveAckConfirmed` until the channel's next commitment. The engine now treats that state as released; the following run passed with release verified in 830 ms.

**Liquidity steward.** On testnet, money flows one way: customer → store → brand. So that the demo can keep selling, an operator-triggered steward sends demo-brand proceeds and store margin above committed capital back to the demo wallet. It never moves a pilot brand's balance and never touches reserved capacity. Its last run had two transfers, both final status `Success`:

| Transfer | Amount |
|---|---|
| brand-a → wallet | 102.86 CKB |
| store margin → wallet | 83.758 CKB |

**Before building the product** we tested the mechanism on a local devnet with unmodified `fnn` v0.10.1 nodes:
- 37 protected sales;
- attacks and crashes;
- a force close;
- on-chain settlement.

Raw evidence is in [`docs/results/devnet-feasibility/`](docs/results/devnet-feasibility/).

## Architecture

![Tillshare system design](docs/media/system-design.png)

- `services/settlement`: the settlement service (TypeScript, Hono, `node:sqlite`).
  - `fiber/rpc.ts`: typed Fiber JSON-RPC client.
  - `domain/`:
    - sale terms and checkout verification;
    - the sale state machine (compare-and-set transitions, written with their events in one transaction);
    - the brand/product/relationship catalog.
  - `orchestrator/engine.ts`: holds, pays the brand, settles or refunds. It persists intent before every side effect, reconciles ambiguous node errors, and recovers after restarts.
  - `orchestrator/ledger.ts`: per-sale reconciliation from the store, brand and wallet nodes.
  - `orchestrator/steward.ts`: testnet liquidity recycling.
  - `brand/authority.ts`: each brand's signed authorizations, atomic stock reservations, and sweeps of orphaned reservations.
  - `wallet/wallet.ts`: the customer side; it verifies with its own node and pinned brand keys.
  - `api/server.ts`: workspaces, pilot onboarding, invites, statements, and checkout capability tokens.
- `apps/web`: the product (Next.js, Tailwind, Motion).
- `infra/testnet`: `fnn` config template and the supervisor that runs the seven nodes.
- `docs/results`: devnet and testnet evidence archives.
- `docs/research`: customer discovery.

Safety rules the engine enforces:
- The customer's payment must be **held** before the brand is paid.
- The brand payment's `tlc_expiry_limit` is derived from the actual incoming TLC expiry minus a safety margin (one mainnet commitment delay plus 30 minutes).
- The customer's lock is capped at 24 h.
- It never cancels after the brand leg has started.
- It settles only with a preimage whose SHA-256 is the payment hash.

## Running it

```bash
pnpm install
pnpm test                       # 32 tests: verification, state machine, engine fault injection, ledger cross-checks, sales search
pnpm dev:api                    # TILLSHARE_NETWORK=devnet|testnet, FNN_RPC_<ROLE>=http://...
pnpm dev:web                    # NEXT_PUBLIC_API_URL=http://localhost:8787
```

The engine tests drive a fake Fiber node through:
- ambiguous send errors;
- an unreachable node;
- unacknowledged and acknowledged TLC removal;
- late brand success during a refund;
- missed collection;
- concurrent checkouts for the last unit;
- a failed store invoice.

Deployment:
- **API:** `scripts/deploy/api.sh` runs the tests and deploys the API and nodes to Fly. Roll back with `fly releases -a tillshare-api` and `fly deploy --image <previous>`.
- **Web:** deployed by Vercel from `main` (`scripts/deploy/WEB-HANDOFF.md`).
- **Evidence:** `scripts/evidence/snapshot.sh` archives it.

## What we learned about Fiber (v0.10.1)

- A node can hold an incoming payment for hash H on its own hold invoice while sending an outgoing payment with the same H, and settles the held one only when asked.
- After a failed payment, a node's route finder caps that route below the failed amount for about 30 minutes, and the cap survives restarts.
- A removed inbound TLC stays in `pending_tlcs` as `RemoveAckConfirmed` until the channel's next commitment.
- A node holds a payment to a hold invoice only until the earlier of the payment's TLC expiry and the invoice's own expiry (`hold_expire_at`). The store invoice must therefore outlive the store's payment to the brand. Tillshare gives it a 24-hour expiry and enforces the 15-minute checkout window by cancelling unpaid invoices.
- A payer's default TLC expiry was about 288 h unless capped with `tlc_expiry_limit`.
- Nodes did not always redial a peer after a restart; the service keeps every role connected to the hub.
- A failed `accept_channel` discards the pending request, so the opener must retry.
