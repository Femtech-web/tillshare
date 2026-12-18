#!/usr/bin/env python3
"""Independent check of a Tillshare evidence batch.

Reads public CKB testnet data and the exported Fiber invoices. It does not call Tillshare's API or read its database.
Every result is labelled with what it rests on:

  PUBLIC   verified from public CKB chain data
  CRYPTO   verified cryptographically from exported Fiber artifacts (signatures, payment secret)
  NODE     reported by a Fiber node we operate; repeated here, not verified
  DECLARED a mapping we state (which node identity owns which on-chain address); not provable from the data
  TESTS    covered only by automated tests

Usage: python3 scripts/verify/verify.py [bundle.json] [--rpc URL] [--invoice-check PATH] [--tamper]
Standard library only. Invoice signatures need tools/invoice-check (built with Fiber's own fiber-types v0.10.1).
"""
import argparse
import copy
import hashlib
import json
import os
import ssl
import subprocess
import sys
import urllib.request

# FundingLock code hash from fnn v0.10.1's official testnet config (config/testnet/config.yml).
FUNDING_LOCK_TESTNET = "0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c"
SECP_LOCK = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))

results = []


def record(kind, claim, ok, detail=""):
    results.append({"kind": kind, "claim": claim, "ok": ok, "detail": detail})


def key(k):
    return str(k or "").lower().removeprefix("0x")


# fnn's default amount an acceptor puts into a channel it auto-accepts (99 CKB occupied capacity + 1 CKB closing fee).
ACCEPTOR_CONTRIBUTION = 100 * 100_000_000


def ckb(shannons):
    return f"{shannons / 1e8:,.8f} CKB".rstrip("0").rstrip(".") + ("" if shannons % 100_000_000 else "")


class Chain:
    def __init__(self, url):
        self.url = url
        self.cache = {}

    def call(self, method, params):
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        req = urllib.request.Request(self.url, body, {"content-type": "application/json", "user-agent": "tillshare-verify/1"})
        # Some Python installs ship without CA roots; fall back to the system bundle, never to unverified TLS.
        cafile = os.environ.get("SSL_CERT_FILE") or ("/etc/ssl/cert.pem" if os.path.exists("/etc/ssl/cert.pem") else None)
        with urllib.request.urlopen(req, timeout=30, context=ssl.create_default_context(cafile=cafile)) as r:
            out = json.load(r)
        if "error" in out:
            raise RuntimeError(out["error"])
        return out["result"]

    def tx(self, h):
        if h not in self.cache:
            self.cache[h] = self.call("get_transaction", [h])
        return self.cache[h]


def flows(chain, txh):
    """Per lock args: shannons in (spent inputs), out (outputs), and the transaction fee. Secp locks only."""
    t = chain.tx(txh)
    tx = t["transaction"]
    ins, outs = {}, {}
    total_in = total_out = 0
    for i in tx["inputs"]:
        prev = chain.tx(i["previous_output"]["tx_hash"])["transaction"]["outputs"][int(i["previous_output"]["index"], 16)]
        cap = int(prev["capacity"], 16)
        total_in += cap
        ins[prev["lock"]["args"]] = ins.get(prev["lock"]["args"], 0) + cap
    for o in tx["outputs"]:
        cap = int(o["capacity"], 16)
        total_out += cap
        outs.setdefault((o["lock"]["code_hash"], o["lock"]["args"]), 0)
        outs[(o["lock"]["code_hash"], o["lock"]["args"])] += cap
    return t, ins, outs, total_in - total_out


def decode_invoices(path, invoices):
    if not path or not os.path.exists(path):
        return None
    p = subprocess.run([path], input="\n".join(invoices), capture_output=True, text=True, check=True)
    return {d["invoice"]: d for d in map(json.loads, p.stdout.splitlines())}


def verify(b, chain, decoded):
    roles = {r: n["funding_lock"]["args"] for r, n in b["nodes"].items()}
    who = {v: k for k, v in roles.items()}
    record("DECLARED", "Node identities and on-chain addresses", True,
           "; ".join(f"{r}: node {n['pubkey'][:12]}… pays from lock {roles[r][:12]}…" for r, n in b["nodes"].items())
           + ". A node's identity key is not its funding key, so this link is stated, not proven.")

    gains = {}
    for name, c in b["channels"].items():
        t, ins, outs, fee = flows(chain, c["funding_tx"])
        committed = t["tx_status"]["status"] == "committed"
        out = t["transaction"]["outputs"][c["funding_index"]]
        is_funding = out["lock"]["code_hash"] == FUNDING_LOCK_TESTNET and out["lock"]["hash_type"] == "type"
        capacity = int(out["capacity"], 16)
        record("PUBLIC", f"{name}: opened on-chain with a Fiber funding lock", committed and is_funding,
               f"tx {c['funding_tx'][:14]}…, {ckb(capacity)} locked")
        declared = {c["opener"]: int(c["funding_amount"]), c["acceptor"]: ACCEPTOR_CONTRIBUTION}
        paid = {who.get(args, args): amount - outs.get((SECP_LOCK, args), 0) for args, amount in ins.items()}
        fee_shares = {r: paid.get(r, 0) - declared[r] for r in declared}
        ok = (set(paid) == set(declared) and sum(declared.values()) == capacity
              and all(v >= 0 for v in fee_shares.values()) and sum(fee_shares.values()) == fee)
        record("PUBLIC", f"{name}: each side put in its stated amount", ok,
               ", ".join(f"{r} {ckb(declared[r])} + {ckb(fee_shares[r])} fee" for r in declared) + f"; channel holds {ckb(capacity)}")

        if not c.get("shutdown_tx"):
            record("PUBLIC", f"{name}: closed cooperatively", False, "no closing transaction in the bundle")
            continue
        ct, _, couts, _ = flows(chain, c["shutdown_tx"])
        spends = any(i["previous_output"]["tx_hash"] == c["funding_tx"] and int(i["previous_output"]["index"], 16) == c["funding_index"]
                     for i in ct["transaction"]["inputs"])
        finals = {r: couts.get((SECP_LOCK, roles[r]), 0) for r in declared}
        closing_fee = capacity - sum(finals.values())
        record("PUBLIC", f"{name}: closed by a transaction spending that channel", ct["tx_status"]["status"] == "committed" and spends and closing_fee >= 0,
               f"tx {c['shutdown_tx'][:14]}…, pays " + ", ".join(f"{r} {ckb(v)}" for r, v in finals.items()) + f", closing fee {ckb(closing_fee)} (charged to {c['opener']}, who closed it)")
        # Balance change inside the channel. fnn charges the closing fee to the party that closes, here the opener.
        gains.setdefault(c["acceptor"], {})[name] = finals[c["acceptor"]] - declared[c["acceptor"]]
        gains.setdefault(c["opener"], {})[name] = finals[c["opener"]] + closing_fee - declared[c["opener"]]

    # What the closes say each party gained or lost, compared with the signed payments.
    sale = b["sales"][0]
    fail = b["failure"]
    sup = b["supplier_payment"]
    inv = decoded or {}

    def dec(invoice):
        d = inv.get(invoice) or {}
        if d.get("decoded"):
            return d
        return {"decoded": False, "signature_valid": False, "signer_is_payee": False, "signer": None, "payment_hash": None, "amount": "0", "description": ""}

    def amount(invoice):
        d = inv.get(invoice)
        return int(d["amount"]) if d and d.get("amount") else None

    price = amount(sale["store_invoice"]) or int(sale["price"])
    share = amount(sale["brand_invoice"]) or int(sale["brand_share"])
    sup_amt = amount(sup["invoice"]) or int(sup["amount"])
    sup_fee = int(sup["fee"])
    src = "signed invoice amounts" if decoded else "bundle amounts (invoice decoder not available)"

    store_c1 = gains.get("store", {}).get("C1 customer-store")
    if store_c1 is not None:
        record("PUBLIC", "Store received exactly one sale's price from the customer (the failed checkout paid nothing)",
               store_c1 == price, f"store's on-chain gain on C1 {ckb(store_c1)}; {src}: one sale at {ckb(price)}; a collected failure would show {ckb(2 * price)}")
    brand_c2 = gains.get("brand", {}).get("C2 store-brand")
    if brand_c2 is not None:
        expect = share - sup_amt - sup_fee
        record("PUBLIC", "Brand's share arrived and paid for the supplier invoice",
               brand_c2 == expect, f"brand's on-chain gain on C2 {ckb(brand_c2)}; expected share {ckb(share)} − supplier {ckb(sup_amt)} − routing fee {ckb(sup_fee)} (fee NODE-reported) = {ckb(expect)}")
    supp_c3 = gains.get("supplier", {}).get("C3 store-supplier")
    if supp_c3 is not None:
        record("PUBLIC", "Supplier received the supplier invoice amount", supp_c3 == sup_amt, f"supplier's on-chain gain on C3 {ckb(supp_c3)}; invoice {ckb(sup_amt)}")
    cust_c1 = gains.get("customer", {}).get("C1 customer-store")
    if cust_c1 is not None:
        record("PUBLIC", "Customer paid one sale's price and nothing for the failed checkout", cust_c1 == -price, f"customer's balance change on C1 {ckb(cust_c1)}")
    store_total = sum(gains.get("store", {}).values()) if "store" in gains else None
    if store_total is not None:
        expect = price - share + sup_fee
        record("PUBLIC", "Store kept its margin (price − brand share) plus the fee for forwarding the supplier payment", store_total == expect,
               f"store's balance change across C1–C3 {ckb(store_total)}; expected {ckb(price)} − {ckb(share)} + {ckb(sup_fee)} = {ckb(expect)}")
    record("PUBLIC", "Limit of the on-chain check", True,
           "Closing balances prove net totals per channel. They match exactly this set of payments, but they do not by themselves show the order or timing of individual payments.")

    # Cryptographic checks on the exported artifacts.
    if decoded is None:
        record("CRYPTO", "Invoice signatures", False, "tools/invoice-check not built; run: cargo build --release --manifest-path tools/invoice-check/Cargo.toml")
    else:
        for label, s in (("sale", sale), ("failed checkout", fail)):
            bi, si = dec(s["brand_invoice"]), dec(s["store_invoice"])
            record("CRYPTO", f"{label}: brand invoice signed by the brand's node",
                   bi["signature_valid"] and bi["signer_is_payee"] and key(bi["signer"]) == key(b["nodes"]["brand"]["pubkey"]), f"signer {str(bi['signer'])[:14]}…")
            record("CRYPTO", f"{label}: store invoice signed by the store's node",
                   si["signature_valid"] and si["signer_is_payee"] and key(si["signer"]) == key(b["nodes"]["store"]["pubkey"]), f"signer {str(si['signer'])[:14]}…")
            record("CRYPTO", f"{label}: store invoice locked to the brand's payment", bi["payment_hash"] == si["payment_hash"], str(bi["payment_hash"])[:18] + "…")
            try:
                terms = json.loads(bi["description"])
                ok = key(terms["retailer"]) == key(si["signer"]) and int(terms["retail"], 16) == int(si["amount"]) and int(bi["amount"]) < int(si["amount"])
                detail = f"brand signed: store {terms['retailer'][:12]}…, price {ckb(int(terms['retail'], 16))}, its share {ckb(int(bi['amount']))}"
            except (KeyError, ValueError, TypeError) as e:
                ok, detail = False, f"unreadable terms: {e}"
            record("CRYPTO", f"{label}: brand's signed terms name this store, price and share", ok, detail)
        pre = sale.get("preimage")
        opens = pre and "0x" + hashlib.sha256(bytes.fromhex(pre[2:])).hexdigest() == dec(sale["brand_invoice"])["payment_hash"]
        record("CRYPTO", "sale: the store holds the brand's secret, which only the brand's node could release after being paid",
               bool(opens), "sha256(secret) equals the signed payment hash" if opens else "secret missing or does not match")
        record("CRYPTO", "failed checkout: no secret exported", not fail.get("preimage"),
               "consistent with the brand never being paid; absence of a secret cannot itself be proven")
        si = dec(sup["invoice"])
        sup_pre = sup.get("preimage")
        sup_opens = sup_pre and "0x" + hashlib.sha256(bytes.fromhex(sup_pre[2:])).hexdigest() == si["payment_hash"]
        record("CRYPTO", "supplier invoice signed by the supplier and paid (secret released)",
               si["signature_valid"] and si["signer_is_payee"] and key(si["signer"]) == key(b["nodes"]["supplier"]["pubkey"]) and bool(sup_opens), f"amount {ckb(int(si['amount'] or 0))}")

    for label, s in (("sale", sale), ("failed checkout", fail)):
        record("NODE", f"{label}: outcome {s['outcome']}", True,
               f"store invoice {s['store_invoice_status']}, brand invoice {s['brand_invoice_status']}, customer payment {s.get('customer_payment', {}).get('status')}, store→brand {s['store_to_brand']['status']}")
    record("TESTS", "Missed collection, payment-timeout refunds and restart recovery", True,
           "covered by services/settlement/test/engine.test.ts, not by this batch")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("bundle", nargs="?", default=os.path.join(ROOT, "docs/results/testnet/batch/bundle.json"))
    ap.add_argument("--rpc", default="https://testnet.ckb.dev/rpc")
    ap.add_argument("--invoice-check", default=os.path.join(ROOT, "tools/invoice-check/target/release/invoice-check"))
    ap.add_argument("--tamper", action="store_true", help="also run against a copy with a falsified brand share, to show the checks can fail")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--corrupted", metavar="DIR", help="check that every bundle in DIR is rejected")
    a = ap.parse_args()
    chain = Chain(a.rpc)
    if a.corrupted:
        accepted = 0
        for name in sorted(os.listdir(a.corrupted)):
            t = json.load(open(os.path.join(a.corrupted, name)))
            results.clear()
            invs = [x for s in (t["sales"][0], t["failure"]) for x in (s["brand_invoice"], s["store_invoice"])] + [t["supplier_payment"]["invoice"]]
            try:
                verify(t, chain, decode_invoices(a.invoice_check, invs))
                bad = [r for r in results if not r["ok"]]
            except Exception as e:  # a bundle that can't even be checked is rejected
                bad = [{"claim": f"unreadable: {e}"}]
            accepted += not bad
            print(f"{'REJECTED' if bad else 'ACCEPTED'}  {name}: {t.get('_corruption', '')}")
            for r in bad[:3]:
                print(f"          fails: {r['claim']}")
        print(f"\n{accepted} corrupted bundles accepted (must be 0)")
        sys.exit(1 if accepted else 0)
    b = json.load(open(a.bundle))
    invoices = [x for s in (b["sales"][0], b["failure"]) for x in (s["brand_invoice"], s["store_invoice"])] + [b["supplier_payment"]["invoice"]]
    decoded = decode_invoices(a.invoice_check, invoices)
    verify(b, chain, decoded)
    if a.tamper:
        honest = list(results)
        results.clear()
        t = copy.deepcopy(b)
        t["sales"][0]["brand_share"] = str(int(t["sales"][0]["brand_share"]) + 100_000_000)
        t["sales"][0]["brand_invoice"], t["failure"]["brand_invoice"] = t["failure"]["brand_invoice"], t["sales"][0]["brand_invoice"]
        verify(t, chain, decoded)
        tampered_failures = [r for r in results if not r["ok"]]
        results.clear()
        results.extend(honest)
        record("SELF-TEST", "A falsified bundle is rejected", len(tampered_failures) > 0, f"{len(tampered_failures)} checks failed on the tampered copy")
    if a.json:
        print(json.dumps(results, indent=2))
    else:
        for r in results:
            print(f"{'PASS' if r['ok'] else 'FAIL'}  {r['kind']:<9} {r['claim']}\n      {r['detail']}")
        failed = [r for r in results if not r["ok"]]
        print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    sys.exit(1 if any(not r["ok"] for r in results) else 0)


if __name__ == "__main__":
    main()
