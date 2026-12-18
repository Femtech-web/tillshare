# Paying brands out in naira: feasibility (18 Dec 2026)

**Status: under investigation, nothing built.** No route exists today from a Tillshare sale on Fiber to a Nigerian bank account without a conversion step outside Fiber. We haven't built a payout screen or a simulated payout.

A completed Fiber sale and a later naira payout are separate events. The brand-first guarantee covers the sale: the brand is paid before the store collects. A payout to a bank is a second, later step by a separate provider, with its own risks and statuses. Tillshare must never show a payout as complete because the sale is.

## What the two providers do

| | Pulse by Shiga | Bachs |
|---|---|---|
| What it is | Converts between naira and stablecoins. **Off-ramp** (stablecoin in, naira to a bank account), on-ramp, and collections | **Collects payments** (naira bank transfer, cards, crypto) into NGN or USD balances, and **pays out** from those balances |
| Assets and networks | USDT and USDC only, on BASE, POLYGON, ARBITRUM, OPTIMISM, ETHEREUM, CELO, PLASMA, SOLANA ([networks](https://docs.pulseshiga.io/networks)) | Crypto collection: USDT/USDC on TRC20, BEP20, ERC20, SOL, BASE, CELO, credited **in USD** ([payment methods](https://docs.bachs.io/guides/payments/payment-method-support.md)). Stablecoin payouts from the USD balance |
| CKB, USDI, RUSD, Fiber | Not supported or mentioned | Not supported or mentioned |
| Crypto to naira | Yes: quote, then an order with a per-order deposit address, then a bank payout | Not stated. NGN bank payouts draw on an **NGN balance**; currency conversion is listed as "coming soon" ([bachs.io](https://bachs.io/), [payouts](https://docs.bachs.io/guides/payouts/global-payouts.md)) |
| Rates and quotes | The rate includes Pulse's pricing; no separate fee is deducted. Quotes last 2 minutes; an order has a 30-minute funding window, and funding after 15 minutes may use the current rate ([quotes](https://docs.pulseshiga.io/quotes), [orders](https://docs.pulseshiga.io/orders)) | Collection fees, e.g. stablecoins 1.5%, naira bank transfer 1.5% capped at ₦2,000 ([pricing](https://bachs.io/pricing)) |
| Limits | Off-ramp at least 10 USDT or USDC, at most ₦100,000,000 per quote | Collection minimums from NGN 100 or $0.10 in crypto; NGN payout minimum NGN 100 |
| Webhooks | `X-Pulse-Signature`: hex HMAC-SHA256 of the raw body; retried for up to 8 hours; deduplicate on the event `id`; order not guaranteed ([webhooks](https://docs.pulseshiga.io/webhooks)) | `X-Bachs-Signature-V2: t=…,v1=…`: HMAC-SHA256 of `timestamp.body` with a 300 s tolerance; at-least-once; 5 tries over about 80 min ([webhooks](https://docs.bachs.io/guides/webhooks/overview.md)) |
| Idempotency | By order `reference` (same body returns the same order; a different body gives 409) | `idempotencyKey` in SDK examples; header name and retention not stated |
| Sandbox | Test base URL; account numbers choose the outcome (`1111111111` completes, `2222222222` rejected, `5555555555` payout fails, `9999999999` expires) ([testing](https://docs.pulseshiga.io/testing)) | Separate sandbox account; test bank `999/0001112223` completes, `998/0001112224` fails ([sandbox](https://docs.bachs.io/integrate/sandbox.md)) |
| Licensing stated | None found in the docs | "Not a bank. Accounts and cards are provided by our licensed partners" (partners not named) |

## Three paths, tested against the brand-first guarantee

| Path | Does the value flow work end to end today? | Does brand-first still hold? |
|---|---|---|
| **1. Sell in a Fiber stablecoin, then convert and pay out.** The sale settles in a stablecoin on Fiber (RUSD on testnet, USDI on mainnet), then becomes USDT/USDC on a supported chain, then goes to Pulse and the bank | **No.** USDI and RUSD are CKB tokens. Neither provider accepts them, and we found no verified route from them to USDT/USDC on a Pulse network. Tillshare is also CKB-only today: stablecoin terms and channels aren't built | Yes for the sale. Fiber stablecoin payments use the same lock. The conversion and payout are separate and add bridge or custody risk |
| **2. Sell in CKB, then convert.** The brand withdraws CKB on-chain, sells it on an exchange that lists CKB, sends USDT/USDC to a Pulse deposit address, and is paid in naira | **Only by hand.** It needs a channel close or on-chain withdrawal, an exchange account with its own KYC, price risk between the sale and the sale of CKB, and four separate steps. No provider exposes CKB-to-NGN as one API | Yes for the sale. The payout depends on an exchange holding the brand's funds |
| **3. The customer pays in naira, then that funds the Fiber sale.** NGN collection (Bachs, or Pulse collections) credits a balance; someone then pays the brand over Fiber | **Not without a custodian.** The naira lands in a provider balance owned by whoever collects it. Pulse's on-ramp delivers USDT/USDC to an address on another chain, not into a Fiber payment | **No.** Whoever collects the naira holds the customer's money before the brand is paid: the exact problem Tillshare removes. It holds only if Tillshare itself collects and pays the brand first from its own Fiber liquidity. That makes Tillshare a payment intermediary, with licensing consequences (below) |

## Which provider fits

- **Pulse is the credible off-ramp partner,** once Tillshare can pay brands in a stablecoin that reaches a Pulse network.
  - It does what a brand needs: stablecoin in, naira to a verified bank account.
  - Its API is documented, with an order state machine, signed webhooks, reference-based idempotency and a deterministic sandbox.
  - We have already used its sandbox in another project.
- **Bachs is a collection platform, not an off-ramp for this case.**
  - It could suit a store that wants to take naira card or transfer payments at the till.
  - But naira collected by the store or Bachs is held before the brand is paid. It can't be the funding leg of a brand-first sale without Tillshare holding the money.

## The blocker, precisely

There is no supported route from **value on Fiber** (CKB, USDI, RUSD) to **USDT/USDC on a network Pulse accepts.** Until one exists, any Tillshare "withdraw to bank" button would depend on a manual exchange step or a custodian. So we haven't built one.

## The smallest real slice, once the blocker is removed

1. **Stablecoin sales on Fiber.**
   - Asset in the signed terms (the wallet already checks the asset).
   - UDT channels for the store and brands.
   - Ledger per asset.
   - Tests and a live batch per asset.
2. **A verified conversion route from that asset to USDC/USDT on a Pulse network**, with on-chain evidence for each conversion.
3. **A brand-side payout module (Pulse):**
   - **Bank account:** confirm it with the name returned by Pulse's bank lookup (`POST /v1/banks/resolve`) before saving it.
   - **Quote:** show the rate, the naira amount and the 2-minute expiry, and refresh it when it expires.
   - **Order:** create it with `reference = payout id` for idempotency.
   - **Funding:** send the stablecoin to the per-order deposit address on the quoted network, inside the 30-minute window.
   - **Webhooks:**
     - verify `X-Pulse-Signature` against the raw body with a constant-time compare;
     - deduplicate on the event `id`;
     - accept events in any order;
     - store every event.
   - **Statuses**, shown exactly as Pulse reports them: `awaiting_payment`, `processing`, `completed` (with `payout_reference`), `expired`, `failed`. A payout is shown as completed only on `order.completed`, never on deposit.
   - **Reconciliation:** the stablecoin sent, the stablecoin Pulse received and the naira paid, per payout. These sit separately from Fiber sale receipts.
4. **Sandbox first.** Each test account outcome (completed, rejected, payout failed, expired, delayed) is exercised before any live key.

## Regulatory questions for a lawyer or a licensed provider

Background:
- The **Investments and Securities Act 2025** (section 357) treats virtual and digital assets as securities; firms offering digital-asset services must register with the SEC ([CryptoSlate summary](https://cryptoslate.com/crypto-laws/nigeria-investments-securities-act-2025-virtual-digital-assets/), [Mondaq](https://www.mondaq.com/nigeria/fin-tech/1695342/how-virtual-assets-service-providers-vasps-can-obtain-licenses-in-nigeria)).
- The SEC announced approvals of digital asset exchanges and other VASPs under the Act ([SEC notice](https://sec.gov.ng/for-investors/keep-track-of-circulars/sec-nigeria-grants-approvals-to-digital-asset-exchanges-and-other-virtual-asset-service-providers/)).
- The **CBN's guidelines on bank accounts for VASPs** (Dec 2023) let banks open designated accounts for SEC-registered VASPs, with restrictions such as no cash withdrawals ([CBN PDF](https://www.cbn.gov.ng/Out/2024/FPRD/GUIDELINES%20ON%20OPERATIONS%20OF%20BANK%20ACCOUNTS%20FOR%20VIRTUAL%20Asset%20Providers.pdf), [PwC summary](https://pwc.com/ng/en/assets/pdf/cbn-guidelines-on-operations-of-bank-accounts-for-virtual-assets-service-providers.pdf)).
- These summaries are law-firm and news commentary. The primary texts need reading by counsel.

Questions:
1. If Tillshare only connects a brand to a licensed off-ramp, is Tillshare itself a VASP under ISA 2025? What changes if Tillshare ever holds or routes the stablecoin?
2. Are Pulse (Shiga) and Bachs' partners registered with the SEC and licensed by the CBN for these services? Which entity is the counterparty to the brand?
3. In path 3, does collecting naira from shoppers and paying brands make Tillshare a payment service provider needing a CBN licence, or can a licensed collector be merchant of record?
4. KYC/KYB: what must Tillshare collect from brands and stores before enabling payouts, and what does the provider collect itself (Pulse's beneficiary NIN/BVN are optional in its API)?
5. Tax: how are a brand's consignment proceeds and conversion gains treated, and who issues records?
6. Are there limits on a business receiving stablecoins for goods sold in Nigeria, and on converting them to naira for business accounts?
