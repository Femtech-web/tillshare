# Tillshare: submission draft

_Draft answers for the CKBoost submission form. Fields marked TODO need the team's input._

## Project summary

Tillshare is a consignment checkout on Fiber Network. When an independent brand's product sells in someone else's store, the brand's share is paid to the brand before the store can collect the sale. The store's invoice and the brand's signed authorization share one payment lock that only the brand's node can open, and it opens only after receiving the brand's full share. The brand is never owed money by the store. After the sale, the brand can spend that share straight away: pay its own supplier over Fiber and restock the shelf.

Live on CKB testnet: https://tillshare.vercel.app

## Target audience

- **Makers and independent brands** who consign stock to local-maker shops, concept stores and boutiques, typically on a 60/40 split paid monthly.
- **Consignment shops** with tens of consignors that want to stop running payout cycles and give makers a reason to choose them.
- **Customers** who want to know the maker was paid. They see one plain verification line and one Pay button.

## Market research

Full write-up with sources: `docs/research/customer-discovery.md`, and the `/research` page on the product.

- **Payouts fail in public.**
  - Made Cleveland vendors could see their items selling but weren't paid for months: amounts from $500 to $1,296.97 and seven small-claims cases (News 5 Cleveland). The store later closed with vendors' stock inside.
  - Brands were owed thousands, one more than $10,000, when Neighborhood Goods closed in January 2024 (Inc., Modern Retail, Beauty Independent).
- **Monthly batch payouts are standard.** Both Made Cleveland ("every seventh of the month") and Rue Saint Paul (monthly, via PayPal) pay consignors at a 60/40 split.
- **Existing consignment software** (ConsignCloud and similar) tracks consignor balances and batches payouts by cash, check or ACH. It tracks what is owed; it doesn't remove the owing.
- **Stripe Connect, compared fairly.** Connect already splits payments: a platform charges once and transfers shares, keeping its fee by transferring less. Automated splits are solved. What Connect doesn't change is that the platform collects first and transfers later. Tillshare's difference is **conditional collection**: the store can't collect until the maker is paid, in one atomic payment, and the maker can verify it without trusting the store. Stripe wins on card acceptance, buyer protection and familiarity.

## User validation

**We haven't run interviews or a pilot with real businesses, and we claim no users.**
- What we have is researched demand (above).
- We also have a working testnet pilot anyone can use at `/pilot`. You create a brand, list a product, consign it, sell it, and see it in both workspaces.
- What remains unvalidated:
  - whether makers would accept invites for per-sale settlement;
  - whether shops would give up the float for less admin;
  - whether shoppers would pay over Fiber at a till. This is the largest risk.
- The discovery document lists the interview questions and the trial metrics we would use.

## User acquisition

- **Through makers' existing shop relationships.**
  - A maker who consigns to several shops carries Tillshare into each one.
  - The store workspace creates invite links.
  - A maker joining by invite is linked to that store immediately.
- **Shops that publish their consignment terms** (split, schedule, SKU limits) are the first targets. The pitch is specific: "your 60/40 monthly payout, settled per sale."
- **A one-shelf trial beside the existing POS for a month**, measuring settlement time, payout-admin hours and invite acceptance. No migration.
- **Receiving nodes.** Fiber LSPs (Cellula, Studio LSP, the hosted LSP in fnn v0.11) can give brands and stores receiving nodes without running infrastructure.

## Business model

A per-sale fee charged to the store, or a monthly fee per brand relationship. A brand-side tier adds supplier payments and statements across all its stores. Every protected sale's payment carries the order, so the payment itself is the sales record.

## How it uses Fiber

- **Linked hold invoices.** The store's invoice reuses the brand's payment hash. `settle_invoice` succeeds only with the brand's preimage. A brand node refuses payments below its signed amount. `fnn` refuses `cancel_invoice` once the preimage is known.
- **Safe expiry.** The engine derives `tlc_expiry_limit` from the actual incoming TLC expiry, so the store can always settle on-chain after paying the brand. The customer's lock is capped at 24 hours.
- **Authorization format.** Invoice signatures from the brand's node key carry the authorization; there is no new signature scheme.
- **Recurring activity on Fiber.**
  - Each sale is two payments: customer → store and store → brand.
  - Each restock is another payment: brand → supplier.
  - These recur between the same businesses, which keeps channels in steady, two-way use.
  - Fees measured on testnet were about 0.1% of the amount, small enough to settle every small sale individually.
- **Deployment.** The testnet deployment runs seven unmodified `fnn` v0.10.1 nodes: hub, store, two brands, supplier, demo wallet and a shared pilot node. Channel funding transactions are on the public CKB testnet explorer.

## What is fully working and what is simulated

Working on public CKB testnet, with real Fiber payments:
- **Settlement:** protected sales. Latest snapshot: 41 settled, every one confirmed `Paid` on the brand's node; median 661 ms from hold to settled.
- **Refusal and recovery:**
  - refusal of tampered checkouts;
  - verified refund when the brand can't be paid;
  - continuity while one brand is offline;
  - concurrent sales.
- **Pilot onboarding:** persistent brands, products, store relationship by invite, protected sale, both workspaces.
- **Supplier payments:** a brand paying its own supplier from proceeds, then restocking.
- **Reconciled ledger:** invoice amount, brand receipt, gross and net margin, and routing fees on both legs. Statements are exported as CSV.
- **Proofs:** per-sale proof pages and JSON, reachable without the repository.

Operated by us for evaluation:
- **Nodes:** all seven.
- **Wallet:** the demo customer wallet is custodial.
- **Directory:** the brand key directory.
- **Businesses:** the demo businesses are fictional.
- **Pilot brands:** these settle on a shared pilot node. Their balances are sub-ledgers reconciled from that node's paid invoices.
- **Sessions:** signed browser tokens, not production authentication.
- **Liquidity steward.** It returns demo-brand proceeds and store margin above committed capital to the demo wallet, so judges can keep buying. It never touches pilot brands or reserved capacity. Its last testnet run made two transfers, both final `Success`.

Simulated outages (operator-run, so visitors' checkouts aren't disrupted):
- **Brand fails after payment:** the brand node is disconnected from the hub, using a scenario-only item.
- **Brand offline:** the brand's authorization service is marked offline.

Not done:
- Real-world users or a pilot with real businesses.
- Returns after settlement.
- Stablecoin (RUSD) sales.
- Mainnet.
- A security audit.

## Roadmap

1. **Validation.** Twenty conversations with makers and shop owners, then one shop trialling one shelf beside its POS.
2. **Brand-run authority.** Each brand runs its own authority beside its own node or a hosted LSP tenant, and publishes its key on its own domain.
3. **Stablecoin sales.** RUSD channels, with the asset bound in the signed terms. The verifier already checks the asset.
4. **POS integration and returns.** Item tags carry the brand authorization. A brand-approved return flow handles refunds after settlement.
5. **Fiber feedback.** Upstream the README findings:
   - route-memory reset;
   - `RemoveAckConfirmed` TLCs lingering in `pending_tlcs`;
   - payer lock caps;
   - redialing peers after restarts.

## Team

TODO: team name and members.

## Links

- Hosted product: https://tillshare.vercel.app
- Settlement API and live node evidence: https://tillshare-api.fly.dev/api/network
- Repository: TODO
- Video: TODO
