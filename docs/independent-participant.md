# Independently controlled participants

**Status: not demonstrated.** Every Fiber node in Tillshare's evidence is operated by us: the hosted testnet service, the fresh-channel batch, and the fault experiments. The batch and fault-experiment nodes ran on a different machine from the hosted service, with their own keys, and spoke to each other only over Fiber's peer-to-peer protocol. That separates processes and keys, **not control**, and we don't present it as independent.

What independence would add:
- **A brand on its own node.** The secret that lets the store collect exists only on hardware we can't touch. The brand's own node, not ours, reports its share as paid.
- **A customer paying from their own wallet.** The protected checkout works for a wallet that only trusts its own node and the brand's published key.

## Why it isn't done yet

1. **Network reachability.** The hosted nodes' peer-to-peer ports aren't reachable from the internet. The Fly app exposes only HTTP on 8080, and its IPv4 address is shared, which can't carry raw TCP. An outside node can't open a channel to our hub until the hub's port (8231) is exposed as a TCP service, on the dedicated IPv6 address or a dedicated IPv4, and announced. This is a small infrastructure change. We didn't make it during the hackathon because it changes the live service.
2. **Brand-side software.** Today the brand logic (signing a sale's terms as an invoice, reporting whether an authorization is unused) runs inside Tillshare's service and calls the brand's node over RPC. An independent brand must not expose its node's RPC to us. It needs a small **brand agent** on its own side that:
   - receives an authorization request (product, quantity, store key, order);
   - checks it against the brand's own stock and terms;
   - creates the signed invoice on its own node;
   - answers status queries.

   Tillshare would then verify the returned invoice against the brand's **self-published** key rather than its own directory. The checkout verification already works this way (`verifyCheckout` takes a trusted brand key). Only the transport is missing.
3. **A real outside participant.** Someone who isn't us has to run the node and hold its keys. We won't simulate this with a second browser or a second node of our own.

## What an outside brand would do

| Step | What | Notes |
|---|---|---|
| 1 | Install `fnn` v0.10.1 and use the official testnet config | `fnn_v0.10.1-*-portable.tar.gz` from the Fiber releases |
| 2 | Create a key and start the node | Keep `ckb/key` and its password; nobody else sees them |
| 3 | Fund the node's address from the CKB testnet faucet | **About 200 test CKB**: a 100 CKB reserve to accept a channel, plus a change cell (≥ 61 CKB) and fees. The faucet gives 10,000 test CKB per claim |
| 4 | Publish the node's public key where the brand controls it | For example its website, or a signed post |
| 5 | Connect to Tillshare's hub and accept a channel from it | The hub opens it with at least 200 CKB. A node auto-accepts only if the opener can spend at least 100 CKB beyond its own reserve |
| 6 | Run the brand agent (to be written) | It signs each sale's terms with the brand's own node |
| 7 | Check the result on its own node | `get_invoice` shows its share `Paid`; its channel balance rises by the share |

An outside customer only needs steps 1–3 and 5, with about 300 test CKB, because it opens its own channel to the hub. Then it pays the store invoice from the checkout's verify kit. The wallet's checks run against the brand's published key.

## The strongest thing we did instead

- **Live engine faults on a separate machine.** Four fresh nodes on a separate machine, with keys the hosted service never had, ran the production engine through faults: [`docs/results/testnet/experiments`](results/testnet/experiments/README.md).
- **A check anyone can run.** A fresh-channel batch whose closing balances anyone can re-check from public CKB data: `python3 scripts/verify/verify.py --tamper`.
- **The checks in code.** The customer wallet's checks (brand signature against a pinned key, store identity, shared lock, terms) are the same code an independent wallet would run (`verifyCheckout`).
