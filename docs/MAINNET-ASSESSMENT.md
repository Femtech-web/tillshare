# Tillshare: evidence review and mainnet feasibility

Status: assessment only, written 18 Dec 2026. Nothing was deployed to mainnet, no real funds were spent, and no production infrastructure was changed.

The promise under test:

> When a customer buys a brand's product through another store, the brand gets its agreed share first, with a verifiable record of the sale and settlement.

## 1. Recommendation

| Decision | Verdict | Why |
|---|---|---|
| Mainnet before the 18 Dec 23:59 UTC deadline | **No-go** | Two correctness blockers were found today (B1, B2). The code has no mainnet network mode (B3). There is no rehearsal yet of the exact mainnet script, including the channel close. |
| One operator-run mainnet loop after the blockers are cleared | **Conditional go** | Every primitive we use exists unchanged in the same v0.10.1 binary on mainnet. The minimal setup locks about 900 CKB, almost all of which comes back when the channels close. On-chain fees are under 1 CKB. |
| Public payments or real merchants on mainnet | **No-go** | All nodes run on one host and we operate them, auth is browser tokens, and there's no audit. Fiber's own README says the implementation is "still a work-in-progress … use it with caution". |
| Strengthening the testnet proof tonight | **Go** | The largest credibility gains need no mainnet. They are: fix B1, replace a check that is true by construction (B2), and close a dedicated set of channels so the explorer shows where the money ended up. |

## 2. Does the current evidence establish the promise?

Testnet snapshot (API, 18 Dec): 42 sales completed, 5 refunded, 6 expired unpaid. The brand's node reports Paid for 42 of 42. No sale was paid from an outside wallet.

| Part of the promise | What exists | Strength | Gap |
|---|---|---|---|
| Brand paid its agreed share first | Brand-signed invoice (amount, store, order and quantity in the signed text); the store invoice uses the same payment hash; the preimage hashes to it; the brand node reports Paid for 42/42 | **Strong cryptographically, weak on independence.** fnn only releases the preimage after receiving the full signed amount, and the store can't collect without it. But we operate the brand node, so a sceptic could say we generated the preimage ourselves without any payment | Nothing on-chain shows that value actually reached a brand. The brand isn't run by an independent party |
| Store proceeds | The store node's `get_payment` fee; margin = price − brand share | **Weak** | The price comes from our database and the margin is computed. The proof page's "equal to the last shannon" check is true by construction (B2). The store invoice's Paid status isn't recorded |
| Failure handling | 5 refunds, each declared only after the store's node stopped holding the customer's payment. Tampered and offline-brand checkouts refused before payment | **Good on node evidence** | The timeout and missed-collection paths are unit-tested only. B1 shows the effective hold window is much shorter than we documented |
| Stock protection | Atomic reservation (unit test: two buyers, one unit, one wins); unpaid checkouts release stock; brand-signed quantity | **Medium** | Stock is application state in our database, not on-chain. No live last-unit race on testnet |
| Supplier payment | A real Fiber payment from brand to supplier: `get_payment` reports Success on the brand node and the supplier invoice is Paid. Done live in a scenario and in the pilot journey | **Good on node evidence** | Same independence gap |
| Restocking | Stock is incremented only after the supplier payment reports Success; a `brand.restocked` event is logged | **Weak** | Database state only; it can't be independently verified and shouldn't be presented as if it could |
| Verifiable record | Per-sale proof page and JSON: signed invoices, preimage, node statuses, our log | **Medium** | Fetching artifacts depends on our API. There is no one-command verifier that reads public data |

**Bottom line:** the evidence shows the mechanism works as designed on real Fiber nodes. It doesn't yet show it to someone who doesn't trust us, because every node is ours and nothing on-chain ties the sales to money that reached a brand.

## 3. Blockers found during this review

> **Update, 18 Dec, 20:00 UTC. B1 was wrong as stated.**
>
> I tested it on the live testnet nodes ([`scripts/experiments/hold-expiry.ts`](../scripts/experiments/hold-expiry.ts); log in [`docs/results/testnet/experiments/hold-expiry-20261218.jsonl`](results/testnet/experiments/hold-expiry-20261218.jsonl)). The setup:
> - A customer's payment was held by a store invoice that expired after **15 minutes**.
> - The store paid the brand, and the brand held back its secret for 16.5 minutes.
> - The brand then went offline and released the secret while disconnected.
>
> What happened:
> - The hold was **not** cut at 15 minutes. Three checks after expiry, spanning at least two of fnn's 60-second timeout cycles, found it still held.
> - The store collected normally once the brand reconnected.
>
> The reason is in fnn's `timeout_hold_tlc` (network.rs): "When invoice is marked as received, we ignore the hold TLC timeout and only remove the TLC when it actually expires." So in v0.10.1 a held customer payment lasts until its own lock expires, about 16 hours here, as we had documented.
>
> Other results from the same run:
> - The 24-hour variant behaved the same.
> - A store invoice left unpaid past its expiry was refused by the node ("invoice is expired").
>
> The B1 change (store invoice expiry 24 h; engine and wallet bound the brand payment by both expiries) is kept as defence in depth: it no longer relies on that special case. **Trade-off:** an unpaid checkout is now closed by Tillshare cancelling it at 15 minutes, rather than by the node refusing it. If the service were down, a customer's own wallet could still pay a stale checkout. The brand's 15-minute authorization would then have expired, so the sale is refunded when the service returns, which Tillshare's wallet checks prevent in the first place.
>
> B2 is fixed (32/32 tests). B3 is open.

**B1. The store's hold on the customer's payment ends when the store invoice expires, about 15 minutes after checkout. We documented about 16 hours.**

- **Source (fnn v0.10.1):**
  - `channel.rs` around line 1748: for a hold invoice, `hold_expire_at = min(invoice timestamp + invoice expiry, tlc.expiry)`.
  - `network.rs` `retry_hold_tlc_sets`: if the node doesn't yet know the preimage, it times out the held payments once `hold_expire_at` has passed.
- **Our settings:**
  - The store invoice is created with `expirySeconds: config.checkoutTtlSeconds` (15 minutes; `engine.ts:47`).
  - The store's payment to the brand gets a lock of up to about 12 hours (`engine.ts:166`, incoming expiry minus the 4.5-hour margin).
- **Failure mode:** a brand payment stalls past the 15-minute window, for example because the brand node accepts the payment and then goes offline. The store node then releases the customer's money. The brand can still claim its share later, so the store pays the brand but never collects. That is a missed collection, and the loss is the store's.
- **Fix (small):**
  1. Create the store invoice with an expiry longer than the store's payment-to-brand lock plus a margin (for example the 24-hour customer lock cap).
  2. Keep the 15-minute checkout window in the application; `onAwaiting` already cancels unpaid invoices.
  3. Make the wallet's "Store can always settle safely" check use the invoice expiry as well as `final_htlc_minimum_expiry_delta` (`verify.ts:81`).
  4. Add an engine test.
  5. Correct "about 16 hours" in the README, on /proof and on the homepage.

**B2. The reconciliation check is true by construction.**

- `ledger.ts` sets `invoice_amount` from our own database and computes `gross = invoice − brand_receipt`. So "item prices equal brand shares plus store margin" can't fail.
- **Fix:**
  1. Read the store invoice's amount and Paid status from the store's node.
  2. Add a check that can fail: the store's channel balance change over a batch must equal Σ prices − Σ brand shares − fees.
  3. Reconcile against the closing transactions on-chain (section 7).
  4. Reword the proof page until then.

**B3. No mainnet mode.** `config.ts` only knows devnet (`Fibd`) and testnet (`Fibt`). Mainnet needs:
- the `Fibb` currency;
- the mainnet explorer;
- the mainnet bootnodes and lock scripts, taken from fnn's `config/mainnet/config.yml`;
- a separate data directory and secrets path, so testnet and mainnet keys and databases can never mix.

## 4. Mainnet support for our primitives (fnn v0.10.1)

The checks below were made against the v0.10.1 source and docs (tag `d9b6bbd`, released 13 Nov 2026; v0.11.0-rc2 is a pre-release).

| Primitive we use | Mainnet | Notes |
|---|---|---|
| Hold invoice: `new_invoice` with `payment_hash` and no preimage | Same | RPC docs: "This condition indicates a 'hold invoice'". Same code path on every network. The only mainnet-specific code is the currency (`Fibb`) and the contract context |
| `parse_invoice` (signature check), `get_invoice`, `settle_invoice` | Same | |
| `cancel_invoice` on a held invoice | Same binary as testnet | The docs say only `Open` invoices can be cancelled, but our testnet refunds cancel `Received` invoices successfully. Re-check in the mainnet rehearsal and rely on the hold-expiry behaviour in B1 as a backstop |
| `send_payment` with `tlc_expiry_limit`, `dry_run`; `get_payment` | Same | Max payment lock 14 days. Invoice `final_expiry_delta` 16 h to 14 d |
| Keysend for the steward | Same | Not needed on mainnet: no steward, nothing is recycled |
| `list_channels` (`pending_tlcs`), `connect_peer`, `shutdown_channel` | Same | `RemoveAckConfirmed` lingering behaviour as found on testnet |
| Funding and commitment scripts | Deployed | `config/mainnet/config.yml`: FundingLock `0xe45b1f8f…f4f1` and CommitmentLock `0x2d45c4d3…406c` (deployment of 28 Feb 2025) |
| Public routing | Optional | Two public mainnet relay nodes are listed in `docs/public-nodes.md`. The minimal plan doesn't depend on them |
| Stablecoin | Available | USDI is whitelisted in the mainnet config. Out of scope: our code is CKB-only |

**Differences that matter on mainnet**

- The defaults are the release-build values:
  - an epoch is treated as 4 h;
  - commitment delay 1 epoch, so after a force close funds are locked about 4 h;
  - minimum forwarding expiry delta 160 min;
  - default forwarding fee 0.1%;
  - default maximum payment fee 0.5%;
  - at most 125 payments in flight per channel.
- **Reserves:** every channel side reserves 100 CKB (99 CKB occupied capacity plus 1 CKB closing fee). This can't be spent off-chain.
- **CKB RPC:** mainnet installs don't pick a public CKB RPC automatically. You must configure a trusted endpoint, ideally your own CKB node.
- **RPC safety:** RPC binds to localhost by default. A remote RPC needs biscuit authentication.
- **Durability:** `store_sync_writes` is off by default. The mainnet config says "A node that holds others' funds should turn it on."
- **Maturity:** the README lists "hold-invoice application protocols" as an unfinished roadmap item. The primitive exists; an official higher-level protocol on top of it doesn't.

## 5. Minimum funding for one sale, one supplier payment, one failure

**Topology.** Four nodes: customer, store, brand, supplier. Three direct channels, no hub:

```
customer ──C1──▶ store ──C2──▶ brand
                   │
                   └──C3──▶ supplier
```

The brand pays the supplier from its proceeds along brand → store → supplier. The store's node forwards that payment for the 0.1% default fee and can't redirect it, because the payment is routed to the supplier's own invoice. That's acceptable for a demo; in production the brand would have its own route.

**Demo amounts.** A 12.00 CKB sale with a 9.00 CKB brand share; a 12.00 CKB failure attempt, which is refunded; a 5.00 CKB supplier payment.

A node only auto-accepts a channel if the opener's spendable amount, after its own 100 CKB reserve, is at least 100 CKB. So each opener funds at least 200 CKB. This was learned on testnet on 18 Dec: a 150 CKB open was refused.

| Channel | Opener funds | Acceptor reserve | Spendable after reserve |
|---|---|---|---|
| C1 customer → store | 200 CKB | 100 (store) | 100 for the customer: sale, failure attempt, buffer |
| C2 store → brand | 200 CKB | 100 (brand) | 100 for the store: brand share, buffer |
| C3 store → supplier | 200 CKB | 100 (supplier) | 100 for the store: supplier payment, buffer |

**Funding per node.**

| Node | Locked in channels | Wallet top-up we'd suggest | Why the extra |
|---|---|---|---|
| Customer | 200 | 300 | Change cell (≥ 61 CKB) and fees |
| Store | 500 | 700 | |
| Brand | 100 | 200 | |
| Supplier | 100 | 200 | |
| **Total** | **≈ 900** | **≈ 1,400** | |

**Cost.**
- About 1,400 CKB of working capital, nearly all of it returned to the four addresses by cooperative closes.
- Non-recoverable: on-chain fees for 3 funding and 3 closing transactions at the default fee rate, under 1 CKB in total, plus a 0.005 CKB forwarding fee.
- Check the CKB price on the day for a dollar figure.

**Avoid force closes.** They lock funds for about 4 hours and need the node online to resolve pending payments.

## 6. Risks

| Risk | What can go wrong | Control |
|---|---|---|
| Keys | Losing `ckb/key` or `FIBER_SECRET_KEY_PASSWORD` makes the funds unrecoverable (official backup guide) | New mainnet keys, never shared with testnet. Encrypted offline backup taken after initialising and before funding. Password kept separate. No key ever on the web host |
| Channel state and backups | Restoring an old `fiber/store` while channels are open can publish a revoked state, which the protocol penalises. Backing up a running node can corrupt it (official guide: stop the node first) | Back up only with the node stopped. Never restore a store older than the latest channel update. Turn on `store_sync_writes`. Close channels cooperatively before any restore or migration. Keep the built-in watchtower on (checks every 60 s by default) |
| Failed payments | Route memory: after a failure, the route is avoided for about 30 minutes | Run the failure demo last, or on its own checkout and channel. Keep the dry-run precheck |
| Refunds | B1 window; the `cancel_invoice` docs vs behaviour mismatch | Fix B1. Confirm in the rehearsal that a cancelled held invoice releases the customer's payment, using `pending_tlcs` and the customer-side `get_payment` |
| Missed collection | The store pays the brand but misses its own collection | B1 fix, plus the existing `missed` outcome and engine test |
| Node upgrades | Storage migrations run at startup since v0.9 | Pin v0.10.1 (v0.11 is a release candidate). Stop, back up and upgrade only after closing channels. Re-run the rehearsal after any upgrade |
| Exposure | Public endpoints that can move mainnet funds | None. Mainnet runs from an operator-only command-line script, separate from the testnet web API. RPC stays on localhost |
| Concentration | All roles on one host, all operated by us | Fine for a demo loop if stated plainly. For a pilot, the brand runs its own node, on its own machine or a hosted tenant it controls |

## 7. What a CKB explorer can verify, and what needs Fiber evidence

| Question | CKB explorer / public CKB RPC | Signed Fiber artifacts (anyone, offline) | A Fiber node's own records |
|---|---|---|---|
| A channel exists between two parties, with this capacity | ✓ The funding transaction is a FundingLock cell | | |
| Where the channel's money ended up | ✓ The cooperative-close outputs to each party's address | | |
| The brand authorised this sale, at this price, store and quantity | | ✓ Brand-signed invoice; check the signature against the brand's published key | |
| The store's invoice was locked to the brand's payment | | ✓ Same payment hash in both signed invoices | |
| The brand released the secret, so the store could collect | | ✓ Preimage hashes to the payment hash; only the brand's node had it | ✓ `get_invoice` Paid on the brand node |
| Each individual payment, its amount, fee and timing | ✗ Never on-chain while the channel is open | | ✓ `get_payment` and `get_invoice` on the nodes involved |
| The brand was paid before the store collected | ✗ | ✓ Implied: the store couldn't collect without the preimage | ✓ Payment timestamps |
| Stock and restocking | ✗ | ✗ | ✗ Application database only |

**The strongest proof anyone can check:** open fresh channels for one batch, run the batch, close the channels cooperatively, then compare the closing outputs with the ledger.

- The brand's close output minus its reserve equals Σ brand shares − Σ supplier payments.
- The supplier's close output minus its reserve equals Σ supplier payments.
- The store's close outputs equal its funding + Σ prices − Σ brand shares − fees.

Every one of those numbers is on a public explorer. The signed invoices and preimages then attribute the totals to individual sales.

## 8. Independent verification tool (design)

**`tillshare-verify`.** It uses no keys and doesn't read our database or our API for truth. Its input is an evidence bundle: a JSON file committed to the repository and also served as a static file. The bundle holds:
- per sale: the brand invoice, store invoice, preimage, expected brand amount and order;
- per batch: the channels' funding and closing transaction hashes, each party's address and reserve, and the ledger's predicted closing balances;
- the brand's and store's public keys, which each party would publish themselves in a pilot.

**Checks (each one prints pass or fail):**

1. **Invoices (offline).** Decode each invoice with Fiber's own `fiber-types` crate, pinned at v0.10.1, through a tiny Rust command-line tool. Alternatively the verifier can call `parse_invoice` on a node they run themselves. Then check:
   - the signature is valid;
   - the payee is the published brand or store key;
   - the currency is `Fibt` or `Fibb` as expected;
   - the signed terms name this store, this order, this quantity and this brand amount.
2. **Linkage (offline).** Both invoices carry the same payment hash; `sha256(preimage) == payment_hash`.
3. **On-chain (public CKB RPC).** No database and no keys; a short Python script, standard library only.
   - Each funding transaction is committed, and its output uses the FundingLock code hash from fnn's own config for that network, with the stated capacity.
   - Each closing transaction spends that funding outpoint.
   - The closing outputs pay the stated addresses the amounts the ledger predicted, to the shannon, with the fee shown separately.
4. **Totals.** The per-sale brand amounts, summed, equal the brand's on-chain gain. Supplier payments likewise. Any difference is printed; nothing is rounded away.
5. **Optional, with the verifier's own access to a node.** `get_invoice` and `get_payment` statuses. Labelled "node-reported" and kept apart from checks 1–4.

**Output.** A table, generated by the script, that the README and the proof page embed. No number is written by hand.

## 9. Strengthening the testnet proof (no mainnet needed)

In order of value per hour:

1. **Fix B1** and correct the exposure claims everywhere. Testnet engine change, test and deploy: about 45 minutes. Needs your approval because it changes the live testnet service.
2. **Fix B2.** Record the store invoice's Paid status and amount from the store's node. Replace the "to the last shannon" line with a check that can fail. Proof-page wording: about 30 minutes.
3. **Evidence batch with closing.** On testnet:
   1. Open the C1–C3 topology fresh, with new roles, so the existing demo isn't disturbed.
   2. Run 3 sales, 1 brand-cancels failure and 1 supplier payment.
   3. Close cooperatively.
   4. Archive the funding and closing transactions.

   This dress-rehearses the mainnet script exactly. About 1–1.5 hours. In the brand-cancels failure, the operator script holds the customer's payment, has the brand withdraw its authorisation, and only then lets the store try to pay the brand. The brand's node refuses, and the customer's payment is released. Because the script controls the order, it's deterministic and needs no node to go offline.
4. **`tillshare-verify` version 1** over that batch's bundle: checks 2–4 in Python, check 1 via `parse_invoice` on a node. About 1.5 hours.
5. **A live last-unit race** as a public scenario: two checkouts for one remaining unit, exactly one signed. About 30 minutes.

## 10. A demo judges can follow: one sale, start to finish

Show business outcomes first and Fiber internals only on request. Use four columns, one per party (customer, store, brand, supplier). Each column shows its balance and stock after every step:

1. **The brand authorises one item at 12.00, its share 9.00.** Stock: 1 reserved.
2. **The customer pays 12.00.** Customer −12.00, with no routing fee on a direct channel; the money is held, not yet the store's.
3. **The brand is paid 9.00 first.** Brand +9.00.
4. **The store collects.** Store +3.00 margin; no fee, because it paid the brand over a direct channel.
5. **The brand pays its supplier 5.00 from those proceeds.** Brand −5.005, supplier +5.00; 2 units restocked.
6. **A second checkout where the brand can't be paid.** The customer's 12.00 returns. Store +0, brand +0, and the stock goes back.
7. **The channels close.** The explorer shows each party's final on-chain balance. It matches the four columns, and the page says by how much, to the shannon.

Every figure links to its evidence: the signed invoice, the preimage, the node status or the closing transaction.

"Check it yourself in 90 seconds":
1. Open the page.
2. Click any closing transaction on the CKB explorer.
3. Run `python3 scripts/verify/verify.py`.

## 11. Minimal safe mainnet plan, once B1–B3 are done

1. **Rehearse on testnet** with the exact script and amounts, including the cooperative closes, and get a clean verifier run on that bundle.
2. **Prepare mainnet.**
   - Separate hosts, or at least separate users and data directories, for each role.
   - New keys and an encrypted offline backup.
   - `store_sync_writes: true`, RPC on localhost only, the watchtower on.
   - A trusted mainnet CKB RPC.
   - fnn v0.10.1 pinned by checksum.
3. **Fund** the about 1,400 CKB in section 5.
4. **Run the operator script** with no public endpoint: open C1–C3, run the sale, the supplier payment and then the failure, and close all three cooperatively.
5. **Publish** the bundle, the verifier output and the transaction hashes. Label it a single operator-run loop with nodes we control, not adoption.

## 12. Verification checklist

- [ ] B1 fixed: the store invoice expiry exceeds the brand payment's lock plus the margin; the wallet check includes invoice expiry; there's an engine test; the documented window is corrected.
- [ ] B2 fixed: no reconciliation check is true by construction; the store invoice's Paid status and amount come from the store's node.
- [ ] B3: a mainnet mode with `Fibb`, the mainnet scripts and bootnodes, a separate data directory, and the operator-only path.
- [ ] Testnet evidence batch: fresh channels, 3 sales, 1 brand-cancels failure, 1 supplier payment, cooperative closes; the closing outputs equal the ledger to the shannon.
- [ ] `tillshare-verify` passes on the batch bundle without our API; a deliberately edited bundle fails.
- [ ] The `cancel_invoice` behaviour on a held invoice is confirmed, and the refund verified on the customer side.
- [ ] Key backups taken with nodes stopped; restore tested on a throwaway node, never on a live one.
- [ ] No mainnet RPC or payment endpoint is reachable from the internet.
- [ ] The public wording says testnet and mainnet loops are operator-run, with no real users.
