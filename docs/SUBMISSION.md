# Tillshare: submission draft

_Draft answers for the CKBoost submission form. Fields marked TODO need the team's input._

## Project summary

Tillshare is a consignment checkout on Fiber Network. When an independent brand's product sells in someone else's store, the brand's share is paid to the brand before the store can collect the sale. The store's invoice and the brand's signed authorization share one payment lock that only the brand's node can open, and the brand's node opens it only after receiving its full share. The brand is never an unsecured creditor of the store.

## Target audience

- **Independent brands and makers** who place stock in concept stores, boutiques and shared retail spaces on consignment, and who run, or can be given, an always-online receiving node.
- **Consignment and concept stores** that want to carry more brands without holding those brands' money, payout cycles or the reconciliation that comes with them.
- **Customers** who want to know the maker was paid. They see one plain verification line and one Pay button.

## Market research

- In consignment, the store collects every sale and pays consignors later, typically monthly. Until then the consignor carries the store's credit risk.
- When stores close, consignors are routinely left unpaid. Examples: [Neighborhood Goods](https://www.inc.com/rebecca-deczynski/neighborhood-goods-has-closed-vendors-want-their-money.html), [2nd Time Around](https://retaildive.com/news/2nd-time-around-shutters-leaves-consignors-hanging/446675), [Fox 5 NY](https://www.fox5ny.com/news/consignment-store-closing-leaving-sellers-empty-handed), [Business of Fashion on stores that don't pay](https://www.businessoffashion.com/articles/retail/what-to-do-when-retailers-dont-pay).
- The strongest conventional alternative is a card platform's split payout, such as Stripe Connect destination charges. It moves the brand's share at the moment of sale, but the platform holds the money, controls payout timing and can reverse transfers. Tillshare's difference is narrower and checkable: the store has no technical way to collect first, and anyone can verify the brand was paid from a signed invoice and the released secret.

## User validation

TODO: we have not run interviews or a pilot. Do not claim any. If time allows, add short quotes from brands or stores you contact, with their permission.

## User acquisition

- Start with brands, not stores. A brand that sells through several stores asks each of them to use Tillshare for its stock. The pitch to the brand is "you are never owed money by a store again."
- For stores, the pitch is supply: "brands trust you with stock because you can't hold their money." This matters most for new shared-retail spaces competing for brands.
- Fiber LSPs (Cellula, Studio LSP, the hosted LSP in fnn v0.11) can give brands and stores receiving nodes without running infrastructure.

## Business model

A per-sale fee charged to the store, or a monthly fee per brand relationship. A brand-side premium tier adds real-time sales feeds and reconciliation. Every protected sale's payment carries the order, so the payment itself is the sales record.

## How it uses Fiber

- Hold invoices with an externally supplied payment hash: the store's invoice reuses the brand's hash.
- `settle_invoice` succeeds only with the brand's preimage. A brand node refuses payments below its signed amount, and `fnn` refuses `cancel_invoice` once the preimage is known.
- The engine derives `tlc_expiry_limit` from the actual incoming TLC expiry, so the store can always settle on-chain after paying the brand. The customer's lock is capped at 24 hours.
- Invoice signatures from the brand's node key are the authorization format: no new signature scheme.
- The live testnet deployment runs six unmodified `fnn` v0.10.1 nodes: a hub, a store, two brands, a supplier and a demo wallet. Channel funding transactions are on the public CKB testnet explorer.

## What is fully working and what is simulated

Working on public CKB testnet, with real Fiber payments:
- protected sales;
- refusal of tampered checkouts;
- refund when the brand can't be paid;
- continuity while one brand is offline;
- a brand paying its own supplier from proceeds;
- concurrent sales;
- per-sale proofs;
- capital and latency metrics.

Operated by us for evaluation:
- All six nodes.
- The demo customer wallet, which is custodial.
- The brand key directory.
- The demo businesses, which are fictional.
- A demo-liquidity steward that periodically returns funds from the demo brands, store and supplier to the demo wallet, so judges can keep buying. Real brands would keep their earnings.

Simulated outage:
- **Brand fails after payment:** the brand node is disconnected from the hub using a scenario-only order.
- **Brand offline:** the brand's authorization service is marked offline.

Not done:
- Real-world users or a pilot.
- Stablecoin (RUSD) sales.
- Mainnet.
- A security audit.

## Roadmap

1. **Brand-run authority.** Each brand runs its own authority beside its own node or a hosted LSP tenant, and publishes its key on its own domain.
2. **Stablecoin sales.** RUSD channels, with the asset bound in the signed terms. The verifier already checks the asset.
3. **POS integrations.** Item tags carry the brand authorization, so customers verify from the tag rather than the store's screen.
4. **Pilot.** Two or three independent brands, each in two stores. Measure brand payout delay and store working capital against their current consignment cycle.
5. **Fiber feedback.** Upstream the findings in the README: route-memory reset, automatic settlement of linked hold invoices, payer lock caps, and redialing peers after restarts.

## Team

TODO: team name and members.

## Links

- Hosted product: TODO (Vercel URL after deploy)
- Settlement API and live node evidence: https://tillshare-api.fly.dev/api/network
- Repository: TODO
- Video: TODO
