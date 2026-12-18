# Live-node verification, 18 Dec 2026

All runs used unmodified Fiber `fnn` v0.10.1 (d9b6bbd) on CKB testnet. Every status below was read from the Fiber nodes. Logs are line-delimited JSON next to this file.

## 1. Hold expiry: does the customer's payment stay held long enough?

**Concern.** The store holds the customer's payment on a hold invoice. Suppose fnn released that hold when the store invoice expired, which was 15 minutes in the original configuration. Then a slow payment to the brand could leave the store having paid the brand without being able to collect.

**What fnn does.** For an invoice that has received its payment, fnn ignores the hold timeout. It removes the payment only near the payment's own lock expiry (`timeout_hold_tlc` in `network.rs`: "When invoice is marked as received, we ignore the hold TLC timeout").

**Tested on the live testnet service** ([`hold-expiry-20261218.jsonl`](hold-expiry-20261218.jsonl), script [`hold-expiry.ts`](../../../../scripts/experiments/hold-expiry.ts)), using raw Fiber RPC:

| Case | Setup | Observed | Result |
|---|---|---|---|
| A | Store invoice expiring after 15 min. The brand receives the store's payment and holds back its secret for 16.5 min, then goes offline and releases it while disconnected | Store invoice still `Received` and the customer's payment still `Committed` at 15:22, 16:22 and 17:22 past creation, which spans two of fnn's 60 s checks. The store collected after the brand reconnected: customer `Success`, store invoice `Paid` | Pass |
| B | The same with a 24 h store invoice (the fixed configuration) | Same | Pass |
| C | A 60 s store invoice paid after 75 s | The customer's wallet refused: "invoice is expired". The store invoice is `Expired` | Pass |

Exact values in A and B: customer payment lock expiry 16 h 10 min after payment (`2026-12-19T11:51:15Z`); store's payment-to-brand limit 41,999,488 ms (11.67 h). The 4.5 h difference is the safety margin for settling on-chain.

**The fix is kept anyway.** Store invoices now last 24 h, unpaid checkouts are cancelled by Tillshare at 15 min, and the engine bounds the brand payment by the earlier of the payment lock and the store invoice expiry, minus the margin. So safety doesn't depend on fnn's special case.

## 2. The production engine on real nodes, with faults injected

Script: [`engine-faults.ts`](../../../../scripts/experiments/engine-faults.ts). Log: [`engine-faults-20261218.jsonl`](engine-faults-20261218.jsonl).

It runs Tillshare's own `SettlementEngine` and `BrandAuthority` against fresh testnet nodes (customer → store → brand, direct channels). Faults are injected by:
- stopping and starting real `fnn` processes;
- discarding a real RPC response;
- replacing the engine instance.

| Case | Fault | Observed | Result |
|---|---|---|---|
| Normal | None | `held → paying_brand → brand_paid → settled` in 1.35 s; customer `Success` | Pass |
| Store node down while held | The store's `fnn` stopped right after the customer's payment was held; the engine kept advancing | Stayed `paying_brand` and was never marked refunded. After the node restarted it settled, and the customer showed `Success` | Pass |
| Lost response | The request to pay the brand reached the store's node, but its answer was thrown away | `brand_leg.send_error` was logged and the outcome read back from the node; `settled` | Pass |
| Engine restart | A new engine instance took over after `brand_paid` | The new instance collected: `settled` | Pass |
| Brand node down after receiving | The brand's `fnn` stopped right after the store's payment was sent | The brand had already released its secret within milliseconds, so this ran as a normal settle (`brand_paid → settled`). It does **not** test a brand that stays unreachable; case A above does | Pass, but weaker than intended |
| Brand withdraws after hold | The brand cancelled its authorization after the customer paid | `held → refunding → refunded`; customer `Failed` (money released), store invoice `Cancelled` | Pass |
| Customer lock too short | The customer's wallet offered a 3 h lock | fnn refused at the sender: "tlc_expiry_limit is too small, final_tlc_expiry_delta: 43800000". Nothing held; the checkout stayed unpaid | Pass |

Values in the normal case:

| | Value |
|---|---|
| Store invoice expiry | 24 h (`2026-12-19T20:49:43Z`) |
| Brand authorization expiry | 15 min |
| Customer payment lock expiry | `2026-12-19T12:59:43Z`, about 16.2 h |
| Store's payment-to-brand limit | 41,999,709 ms (11.67 h) |

## 3. Last-unit race on the deployed service

Script: [`last-unit-race.ts`](../../../../scripts/experiments/last-unit-race.ts). Log: [`last-unit-race-20261218.jsonl`](last-unit-race-20261218.jsonl).

Setup:
- One pilot brand with eight products of exactly one unit each, on the live API.
- For each product, two tills (separate store sessions) prepare their checkout request and release it at a shared start time. A round counts as concurrent only if both requests were sent before either answer arrived, and all 8 were.

Results:
- **8 of 8 rounds produced exactly one checkout.** The other till got "Not enough consigned stock", and no money moved for it.
- **6 winners paid:** 6 sales `settled`, each brand authorization `Paid` once. Each product shows 1 sold and 0 available.
- **2 winners abandoned:** each unit was held by its open checkout. After 15 minutes both checkouts expired, and both units were available again (available 1, held 0). One was sold again and paid.
- **Final inventory:** 7 sold, 1 available, 0 held. That's 9 checkouts: 7 completed, each with the brand paid once, and 2 expired unpaid. No duplicate brand payment or collection.
- **Limit:** till 1's request left microseconds earlier in every round and won each time. This shows the reservation holds under overlapping requests, not under every possible ordering. The atomic reservation itself is also covered by an engine test (two checkouts for the last unit, one wins).

## What was not shown live

- **Missed collection** (the brand is paid, but the store can't collect before the customer's payment expires). The store invoice requires a lock of at least 12.2 h (`final_expiry_delta`), so reaching this live means waiting more than 12 hours. It is covered by an engine test, and fnn refuses to cancel once the secret is known.
- **A brand that stays offline after receiving payment but before releasing its secret.** Case A shows a brand holding the secret for 16.5 minutes and briefly offline. A longer outage wasn't run.
- **Independently operated participants.** Every node above is operated by us; see [`docs/independent-participant.md`](../../../independent-participant.md).
