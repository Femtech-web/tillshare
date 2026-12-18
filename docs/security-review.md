# Security and correctness review (self-review, 18 Dec 2026)

This is our own review, not a professional audit. Each area lists what could go wrong, what stops it, and the evidence: an automated test, a live run, or reasoning only.

## Findings fixed

| # | Finding | Impact | Fix | Evidence |
|---|---|---|---|---|
| F1 | The proof page's "item prices equal brand shares plus store margin" was true by construction: the margin was derived from the price and the price came from our own records | A misleading reconciliation that couldn't fail | The ledger takes the price and Paid status from the store node's invoice. Three record-versus-node cross-checks replace the line | Engine test "ledger reads the price from the store node's invoice…"; live: 44 of 44 |
| F2 | The store invoice expired with the 15-minute checkout window, so hold safety relied on an fnn special case (a received invoice ignores the hold timeout) | Without that special case, a slow brand payment could end in a missed collection. The live experiment showed fnn v0.10.1 does keep the hold | Store invoices last 24 h. Unpaid checkouts are cancelled by the engine at 15 min. The brand payment is bounded by both expiries. The wallet's hold check includes the invoice expiry | Engine and wallet tests; [live experiment](results/testnet/experiments/README.md) |
| F3 | A refund could be declared while the store's node still listed the customer's payment as acknowledged-removed (`RemoveAckConfirmed`); the earlier check waited forever | Refunds stuck in "refunding" | An acknowledged removal is treated as released; anything else still blocks | Engine test; outage scenario on testnet (release confirmed in 830 ms) |
| F4 | The verifier crashed on an invoice it couldn't decode instead of failing the check | A corrupted bundle was rejected, but for the wrong reason | Undecodable invoices count as failed signature checks | `verify.py --corrupted`: 7 of 7 rejected |
| F5 | Checkout pay token optional on the server | Anyone with a checkout id could pay it from the demo wallet | `REQUIRE_CHECKOUT_TOKEN=1` on the live API, after the frontend that sends it was deployed | Live: no token → 403, wrong token → 403, right token → settled |

## Areas reviewed

| Area | Risk | What stops it | Evidence |
|---|---|---|---|
| Shared payment hash and secret | The store collects without paying the brand | The store invoice can be settled only with the brand's secret, and only the brand's node has it. The engine settles only with a secret whose SHA-256 equals the hash | Engine code; tampered-checkout scenario (swapped secret refused); live batch |
| Expiry and timelocks | The store pays the brand but can't collect | Brand payment limit = min(payment lock, store invoice expiry) − 4.5 h. A customer lock shorter than the store invoice's 12.2 h minimum is refused by fnn at the sender | Tests; live: customer lock too short refused; hold-expiry experiment |
| Replay and stale authorizations | One brand authorization sold twice, or used after it lapsed | The wallet requires the brand to report the authorization `Open`. The brand invoice expires in 15 min. The engine refunds if the authorization isn't `Open` when the brand is about to be paid | Tests (replay, expired); tampered-checkout scenario (replay refused) |
| Forged or tampered invoices | A fake brand, edited terms or a different hash | The signature is checked against a pinned brand key, the terms are inside the signed text, and the hashes must match | 12 verification tests; five tampered checkouts refused live |
| Wrong brand identity | A pilot brand impersonates a demo brand on the shared node | The signed terms carry the brand id; the wallet matches key **and** id | Verification logic; pilot brands share one node key by design (stated) |
| Inventory races | Two checkouts sell the last unit | The reservation is made in one database transaction before the brand signs | Engine test; live race 8 of 8 rounds, one winner each |
| Duplicate settlement or payment | The brand is paid twice; the store collects twice | The brand payment is sent only on the compare-and-set move from `held` to `paying_brand`. Settling again returns "already paid" | State-machine tests; live race: 6 sales, 6 brand `Paid`, no duplicates |
| Out-of-order events, retries, crashes | Acting on stale state after a restart | Every step re-reads the node. Transitions are compare-and-set with their events in one transaction. Intent is stored before side effects | Live: engine restart after `brand_paid` → settled; store node down → waits, then settles |
| Ambiguous node answers | A refund declared on a timeout | `unknown` leaves the sale where it is. A refund needs the node to report `Failed` or no payment session after a grace period | Test; live lost-response case → settled |
| Route failure | The customer's money is stuck | A route failure to the brand → refund, confirmed by the store's node | Outage scenario on testnet |
| Missed collection | The store pays the brand, then the customer's payment expires | Recorded as `missed` (the store bears it); fnn refuses to cancel once the secret is known | Test only (live needs a wait of more than 12 h) |
| Liquidity exhaustion | The customer pays, then the store can't pay the brand | Capacity and route are checked before the customer pays; open checkouts reserve capacity | Wallet capacity checks; testnet scenarios |
| Misleading summaries | Figures that look checked but can't fail | F1; independent batch figures computed from public data | `verify.py`, `--corrupted` |
| Evidence tampering | An edited bundle passes | 7 corrupted bundles, each rejected by the check it targets | `verify.py --corrupted docs/results/testnet/batch/corrupted` |
| Supplier payments from shared pilot funds | Two payments spend the same proceeds; a fee overdraws the balance; an invoice is paid or restocked twice | The amount plus a fee cap (0.5% + 0.01 CKB) is reserved in one database transaction before sending, and the cap is passed to fnn. One payment per invoice hash; an unclear send is settled from the node's record; the restock is claimed once, when the node reports success | `upstream.test.ts` (6 tests); `scripts/deploy/supplier-check.py` on the live service |
| Statement exports | A brand name or note runs as a spreadsheet formula | Text cells starting with `=`, `+`, `-`, `@`, tab or carriage return are written with a leading `'` | `csv.test.ts` |
| Sessions and operator access | A forged workspace session; a guessed admin token | Sessions are HMAC-signed with expiry. The API refuses to start on Fly without `SESSION_SECRET`. The admin token is compared in constant time | API code; 401/403 checks on the live service |
| Operator actions | Visitors disrupt others; unauthorized withdrawals | Fault scenarios and the steward need the admin token. Withdrawing an authorization is limited to the operator or the pilot brand's owner. Rate limits per address | API code; 403 on operator scenarios for visitors |

## Open

- **All nodes are ours.** The brand-first guarantee is enforced by Fiber, but every piece of evidence comes from nodes we run. See [`independent-participant.md`](independent-participant.md).
- **The brand key directory is ours.** In production, each brand publishes its key and the wallet pins it.
- **No accounts.** Browser tokens are suitable for a testnet demo, not for merchants.
- **Missed collection and a long brand outage** are covered by tests and reasoning only, not by a live run.
- **No external audit.**
