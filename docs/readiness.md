# Production readiness

What exists today, what's missing, and whether each gap blocks the testnet demonstration or real merchant use. "Exists" means built and exercised. Anything proposed is labelled as proposed.

| Area | Exists today | Missing | Blocks the testnet demo? | Blocks real merchants? | To close it |
|---|---|---|---|---|---|
| Stablecoin payments | CKB only. The signed terms carry `asset: "CKB"`, and the wallet refuses a mismatched asset | A UDT such as USDI on mainnet (whitelisted in fnn's mainnet config); asset-specific terms and channels | No | Yes: shops price in dollars | Fund UDT channels, set the asset in terms, test the full flow per asset |
| POS and retail integration | None. The store uses Tillshare's own workspace | Connectors and external identifiers | No | Yes, for most shops | [Integration contract](#integration-contract-proposed) below |
| Authentication | Signed browser tokens per workspace; pilot brands are private to the browser that made them; the checkout pay token is enforced | Accounts, recovery, staff roles, audit trail | No | Yes | Real accounts with roles; tokens tied to devices; admin actions logged |
| Independent brand nodes | All nodes operated by us | A brand agent, an exposed hub port, real outside brands | No (stated plainly) | Yes: it's the core trust claim | [`independent-participant.md`](independent-participant.md) |
| Keys, backups, channel recovery | Testnet keys held as host secrets; official backup guidance noted | Offline encrypted backups, restore drills, a watchtower setup per party | No | Yes | Back up with nodes stopped, never restore a stale store while channels are open, run a watchtower, rehearse a cooperative close |
| Liquidity and receiving capacity | Capacity checks before the customer pays; reservations per open checkout; an operator steward on testnet | Rebalancing for real flows; monitoring of inbound capacity per brand | No | Yes, at volume | Inbound liquidity per brand (an LSP or channel opens); alerts before capacity runs out |
| Security audit and monitoring | 32 automated tests, live fault experiments, a [self-review](security-review.md) | An external audit; alerting on stuck sales and node health | No | Yes | Independent review of the settlement engine and wallet checks; alerts on `paying_brand` older than N minutes |
| Merchant onboarding and support | Pilot onboarding with invites; CSV statements | Contracts, support, consignment terms per relationship | No | Yes | Written consignment agreement mapped to signed terms; a support process |
| Consumer protection, returns, disputes | Refunds only for failures before the sale completes | Post-sale returns and disputes | No | Yes | [`design/returns.md`](design/returns.md) |
| Mainnet | Assessment and costs (about 900 CKB locked for one loop) | A mainnet mode, keys, rehearsal | No | Yes | See the README's Mainnet section |

## Integration contract (proposed)

**Status:** a design only. Nothing here is implemented, and Tillshare isn't compatible with Shopify or any POS today.

The aim: a store keeps its existing POS and inventory system, and sends only eligible consigned sales through Tillshare.

```
POS / inventory ──(1) map product──▶ Tillshare ──(3) protected checkout──▶ customer pays
       ▲                                │
       └────(5) signed webhook: sale.settled / sale.refunded / inventory.changed
```

1. **Mapping.** `PUT /api/integrations/{store}/products/{external_id}` links an external product id to a Tillshare SKU, and so to the brand and its terms. The brand's terms are still signed by the brand's node per sale. The POS can't set a brand's share.
2. **Authentication.** A per-store API key, scoped to that store, sent as `Authorization: Bearer`. Separate from browser sessions, and revocable.
3. **Protected checkout.** `POST /api/checkouts` with `{ sku | external_id, qty, external_ref }` and an `Idempotency-Key` header. A retried request returns the same checkout instead of reserving a second unit. The response carries the checkout link and its pay token for the till to show as a QR code.
4. **Settlement.** Unchanged: the brand is paid first through the existing engine.
5. **Webhooks.**
   - Events: `sale.settled`, `sale.refunded`, `sale.expired`, `inventory.changed`.
   - Each delivery is signed with HMAC-SHA256 over the body and a timestamp (header `Tillshare-Signature: t=…,v1=…`), carries a unique `event_id`, and is retried with backoff.
   - The POS must treat `event_id` as idempotent. A `sale.settled` event includes the payment hash so the POS can link to the public proof.
6. **Inventory conflicts.** Tillshare's brand-side count is authoritative for consigned units, because the brand's node signs each sale. The POS receives `inventory.changed` and must not oversell. A POS sale of a consigned item outside Tillshare is recorded as **unprotected**: it is never shown as brand-first settled.

**Small changes worth making first**, all backward-compatible:
- an optional `external_ref` on checkouts;
- `Idempotency-Key` support on `POST /api/checkouts`;
- an event log table that webhooks would read from.

None changes the settlement engine or checkout authorization.
