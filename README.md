# Tillshare

**Your products may sit in someone else's store. Your money shouldn't have to.**

Tillshare is a consignment checkout on [Fiber Network](https://github.com/nervosnetwork/fiber). When an independent brand's product sells in someone else's store, the brand's share reaches the brand **before the store can collect the sale**. No monthly payout, no balance owed, nothing for the brand to chase if the store closes.

- Live product: _see the submission link_ (Next.js, CKB testnet)
- Live settlement API and node evidence: https://tillshare-api.fly.dev/api/network
- Six unmodified `fnn` v0.10.1 nodes (hub, store, two brands, an upstream supplier, a demo customer wallet) on **public CKB testnet**

> Everything runs on CKB testnet with test CKB. The store, brands and supplier are fictional demo businesses whose nodes we operate.

## The problem

In consignment, the store keeps all of the money and pays the brand later, usually monthly. Until then the brand is an unsecured creditor of every store that carries it. When a store closes, consignors are routinely left unpaid ([Inc.](https://www.inc.com/rebecca-deczynski/neighborhood-goods-has-closed-vendors-want-their-money.html), [Retail Dive](https://retaildive.com/news/2nd-time-around-shutters-leaves-consignors-hanging/446675), [Fox 5 NY](https://www.fox5ny.com/news/consignment-store-closing-leaving-sellers-empty-handed)).

## How it works

1. **The brand signs the sale.** The brand's own Fiber node issues an invoice for its share. The price, quantity, authorized store and order travel in the invoice description, so the node's signature covers them.
2. **The store issues its invoice with the same payment lock** (the brand's payment hash) for the full price.
3. **The customer's wallet checks both** with its own node: the brand's signature against a pinned key, the store's identity, the shared lock, price and quantity, expiry, and that the brand reports the authorization unused. It also checks capacity before any money moves. Then it pays; the money is **held** at the store.
4. **The store pays the brand first**, from its own channel, under the same lock.
5. **The brand's node releases the secret** only after receiving its full signed amount.
6. **Only then can the store collect** the customer's payment with that secret.

![How Tillshare settles a sale](docs/media/how-it-works.png)

If the brand cannot be paid, the secret is never released: the store cannot collect, and the customer's held payment is released.

## What is guaranteed, and what is not

Enforced by the payment itself, for sales made through a verified checkout:

- The store cannot settle the customer's payment without the brand's secret (`settle_invoice` rejects any other preimage).
- The brand's node refuses less than the signed amount, so a short payment never releases the secret.
- Once the store knows the secret, `fnn` refuses to cancel the customer's payment: the sale can only complete.
- The brand's proceeds sit in the brand's own channel and settle on-chain to its own address.

Not guaranteed:

- **Sales outside a verified checkout.** A store can still take cash, or show a customer an invoice that skips the checks. Our tampered-checkout scenario shows the wallet refusing such invoices; it cannot stop a store from never creating one.
- **Store expiry exposure.** After paying the brand, the store must settle before the customer's payment expires (about 16 h with our settings). If it stays offline past that, it loses the brand's share; the brand keeps it and the customer is refunded.
- **Offline brands.** A brand needs an always-online receiving node. Offline brands are refused before customer money moves.
- **Testnet and custody.** All six nodes are ours; the demo customer wallet is custodial for evaluation; the brand directory is ours (in production each brand publishes its key).

## Evidence

Every claim is backed by real payments you can inspect in the product's **Proof** page, which labels each fact by who you must trust: *anyone can check* (signatures, preimage), *reported by a node*, *on CKB testnet* (channel funding and closing transactions), or *Tillshare's own log*.

Six scenarios run live on testnet from the Proof page (rate limited, one at a time):

| Scenario | What must happen |
|---|---|
| Protected sale | Brand paid, then store settles |
| Tampered checkouts | Five manipulations refused (swapped secret, tripled quantity, replay, impostor brand key, edited signed text); a genuine checkout then pays |
| Brand fails after payment | The store's payment to the brand fails, the customer is refunded |
| One brand offline | Its sale is refused before money moves; the other brand keeps selling |
| Brand pays its supplier | A brand pays its own upstream supplier from proceeds, restoring its receiving capacity |
| Five sales at once | Concurrent sales from one store channel |

Before building the product we tested the mechanism on six unmodified `fnn` v0.10.1 nodes on a local devnet: 37 protected sales, attacks, crashes, a force close and on-chain settlement. Raw evidence: [`docs/results/devnet-feasibility/`](docs/results/devnet-feasibility/).

## Architecture

![Tillshare system design](docs/media/system-design.png)

- `services/settlement`: the settlement service (TypeScript, Hono, SQLite)
  - `fiber/rpc.ts`: typed Fiber JSON-RPC client
  - `domain/`: sale terms, checkout verification, the sale state machine (compare-and-set transitions, illegal edges rejected)
  - `orchestrator/engine.ts`: holds, pays the brand, settles or refunds; persists intent before every side effect; recovers after restarts
  - `orchestrator/liquidity.ts`: capacity prechecks and reservations before a customer commits
  - `brand/authority.ts`: each brand's terms, stock and signed authorizations
  - `wallet/wallet.ts`: the customer side; verifies with its own node and pinned brand keys
  - `orchestrator/scenarios.ts`, `api/proof.ts`: live scenarios and the three-tier proof
- `apps/web`: the product (Next.js, Tailwind, Motion)
- `infra/testnet`: `fnn` config template and the supervisor that runs the six nodes
- `docs/results`: devnet feasibility evidence

Safety rules the engine enforces:

- The customer's payment must be **held** (received, not settled) before the brand is paid.
- The brand payment's `tlc_expiry_limit` is derived from the **actual incoming TLC expiry** minus a safety margin (one mainnet commitment delay plus 30 minutes), so the store can always settle on-chain after paying.
- The customer's lock is capped at 24 h.
- Never cancel after the brand leg has started; `fnn` also refuses this once the secret is known.
- Settle only with a preimage whose SHA-256 is the payment hash.

## Running it

```bash
pnpm install
pnpm test                       # verification and state-machine tests
pnpm dev:api                    # TILLSHARE_NETWORK=devnet|testnet, FNN_RPC_<ROLE>=http://...
pnpm dev:web                    # NEXT_PUBLIC_API_URL=http://localhost:8787
```

Testnet deployment: `Dockerfile` and `fly.toml` run the six nodes and the service on one machine; `services/settlement/src/ops/bootstrap.ts` opens the channel plan one channel at a time.

## What we learned about Fiber (v0.10.1)

- A node can hold an incoming payment for hash H on its own hold invoice while sending an outgoing payment with the same H, and settles the held one only when asked. On restart it settles automatically from the stored secret.
- After a failed payment, a node's route finder caps that route below the failed amount for roughly 30 minutes, and the cap survives restarts. Tillshare dry-runs the route before customers pay and runs its outage test with a scenario-only item priced above every real product.
- A payer's default TLC expiry was about 288 h unless capped with `tlc_expiry_limit`.
- Nodes did not always redial a peer after a restart; the service keeps every role connected to the hub.
- A failed `accept_channel` discards the pending request, so the opener must retry.
