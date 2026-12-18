# Check every number

Every claim Tillshare makes, what it rests on, and how to check it yourself. The kinds of evidence, strongest first:

| Kind | Means | You need to trust |
|---|---|---|
| **Public** | Read from public CKB testnet data | Nothing beyond the chain |
| **Crypto** | Checked from exported Fiber artifacts: invoice signatures, a released payment secret | Nothing beyond the maths and Fiber's invoice format |
| **Node** | Reported by a Fiber node we operate | Our node |
| **Declared** | A link we state, such as which node owns which on-chain address | Us |
| **Tests** | Covered by automated tests, not by a live run | The test suite |

## The fresh-channel batch

```bash
cargo build --release --manifest-path tools/invoice-check/Cargo.toml   # once
python3 scripts/verify/verify.py --tamper
```

The verifier needs Python 3 (standard library only) and the public CKB testnet RPC (`--rpc` to use another). Invoice decoding uses `tools/invoice-check`, a small Rust program built on Fiber's own `fiber-types` crate at v0.10.1, the release the nodes run.

| Claim | Kind | How it's checked |
|---|---|---|
| Each channel was opened with a Fiber funding lock and the stated capacity | Public | The funding transaction is committed, and its output uses the FundingLock code hash from fnn's testnet config |
| Each side put in its stated amount | Public | Inputs minus change, per address; the shares of the fee add up to the transaction fee |
| Each channel was closed by a transaction spending it | Public | The closing transaction is committed and spends the funding outpoint |
| The customer paid exactly one sale, and nothing for the failed checkout | Public | The customer's balance change across the channel equals minus one signed price |
| The brand's share arrived and paid for its supplier | Public | The brand's balance change equals its signed share, minus the supplier invoice, minus the routing fee (the fee is node-reported) |
| The store kept its margin plus the forwarding fee | Public | The store's balance change across all three channels |
| The supplier received the supplier invoice | Public | The supplier's balance change equals the signed invoice amount |
| Brand and store invoices are signed by the brand's and the store's nodes | Crypto | The signature is valid, the signer is the payee, and the signer is the stated node key |
| The store invoice is locked to the brand's payment | Crypto | Both invoices carry the same payment hash |
| The brand signed this store, price and share | Crypto | The terms are read from the brand-signed description |
| The store holds the brand's secret | Crypto | `sha256(secret)` equals the signed payment hash |
| The failed checkout exported no secret | Crypto | Absent from the bundle. Absence alone can't be proven; the on-chain totals show no payment was collected |
| Outcomes: settled, refunded | Node | Repeated from the nodes' statuses, not verified |
| Which node identity owns which address | Declared | Fiber's invoice-signing key isn't its funding key |
| The checks can fail | Self-test | `--tamper` changes the brand's share and swaps an invoice in a copy; the run must fail |
| Corrupted evidence is rejected | Self-test | `--corrupted docs/results/testnet/batch/corrupted` runs seven altered bundles (swapped invoice, wrong secret, edited invoice, swapped closing transaction, inflated fee, wrong brand key, overstated funding); each must be rejected |

**Limit:** closing balances prove totals per channel, not the order of individual payments. The four nodes in the batch are ours.

## The hosted service

| Claim | Kind | Where |
|---|---|---|
| Every completed sale's brand invoice reads `Paid` on the brand's node | Node | `/api/metrics` → `money.brand_node_paid_confirmations`; per sale `/api/proof/<payment_hash>` |
| Prices and brand shares match the nodes' own invoices | Node | `/api/metrics` → `checks` |
| A sale's brand invoice and store invoice are signed and share a payment hash; the released secret opens it | Crypto | `/api/proof/<payment_hash>` gives both invoice strings and the secret; decode them with `tools/invoice-check` |
| Refunded only after the store's node confirmed the release | Node and tests | The sale's timeline in `/api/proof/<payment_hash>`; `engine.test.ts` |
| Scenario results | Node | `/api/scenarios`, with every run including failures |
| Channel funding transactions | Public | `/api/network` links each to the CKB testnet explorer |

Archived copies: [`docs/results/testnet/`](results/testnet/). The README's measured table is written from the latest archive by `python3 scripts/evidence/readme.py`.

## The hold-expiry experiment

[`scripts/experiments/hold-expiry.ts`](../scripts/experiments/hold-expiry.ts) ran on the live testnet nodes using raw Fiber RPC. Its log is [`hold-expiry-20261218.jsonl`](results/testnet/experiments/hold-expiry-20261218.jsonl).

It shows:
- A held customer payment survived a brand holding its secret back for 16.5 minutes. That was past a 15-minute store invoice expiry.
- The brand then went briefly offline, and the store collected afterwards.
- An expired, unpaid invoice was refused by the node.

The statuses in the log are node reports.

## Before the product: devnet feasibility

[`docs/results/devnet-feasibility/`](results/devnet-feasibility/) covers six unmodified fnn v0.10.1 nodes on a local CKB devnet:
- 37 protected sales;
- attack tests;
- crash recovery;
- a force close with on-chain settlement.
