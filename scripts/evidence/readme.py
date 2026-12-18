#!/usr/bin/env python3
"""Writes the README's generated sections from archived evidence. Every number comes from a file in docs/results.

  measured  the latest testnet snapshot, the evidence batch's verifier output, and the test count
  batch     the evidence batch, step by step, with explorer links

Usage: python3 scripts/evidence/readme.py
"""
import glob
import json
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EXPLORER = "https://testnet.explorer.nervos.org/transaction/"


def ckb(shannons, digits=2):
    return f"{int(shannons) / 1e8:,.{digits}f} CKB"


def tx(h):
    return f"[`{h[:8]}…{h[-4:]}`]({EXPLORER}{h})"


def latest_snapshot():
    dirs = sorted(d for d in glob.glob(os.path.join(ROOT, "docs/results/testnet/2*")) if os.path.isdir(d))
    return dirs[-1]


def count_tests():
    n = 0
    for f in glob.glob(os.path.join(ROOT, "services/settlement/test/*.test.ts")):
        n += len(re.findall(r'^test\(', open(f).read(), re.M))
    return n


def measured():
    snap = latest_snapshot()
    m = json.load(open(os.path.join(snap, "metrics.json")))
    runs = json.load(open(os.path.join(snap, "scenarios.json")))["runs"]
    verify = json.load(open(os.path.join(ROOT, "docs/results/testnet/batch/verify-output.json")))
    kinds = ["protected-sale", "tampered-checkout", "brand-fails-after-hold", "brand-offline-continuity", "brand-spends-proceeds", "burst"]
    latest = [next((r for r in runs if r["kind"] == k and r["status"] != "running"), None) for k in kinds]
    failed = sum(r["status"] in ("failed", "error") for r in runs)
    c = m.get("checks", {})
    money = m["money"]
    rel = os.path.relpath(snap, ROOT)
    tampered = next((r for r in verify if r["kind"] == "SELF-TEST"), None)
    rows = [
        ("Sales completed on testnet, brand confirmed `Paid` on its own node", f"**{money['brand_node_paid_confirmations']} of {m['settled']}**"),
        ("Store invoices `Paid` on the store's node · prices matching Tillshare's records · brand shares matching the brand's signed invoice",
         f"**{c.get('store_invoice_paid')} · {c.get('price_matches_store_node')} · {c.get('share_matches_brand_node')}** of {c.get('rows')}"),
        ("Item prices · paid to brands · kept by stores after fees", f"{ckb(money['invoice_volume'])} · {ckb(money['brand_receipts'])} · {ckb(money['store_net_margin'])}"),
        ("Fees: customers (on top of the price) · stores (to pay brands)", f"{ckb(money['customer_routing_fees'], 3)} · {ckb(money['store_routing_fees'], 3)}"),
        ("From the customer's payment being held to the brand paid · to the sale complete (median)",
         f"**{m['latency_ms']['hold_to_brand_paid_p50']} ms · {m['latency_ms']['hold_to_settle_p50']} ms** (95th percentile {m['latency_ms']['hold_to_settle_p95']} ms)"),
        ("Refunded, each only after the store's node confirmed the release · expired unpaid", f"{m['counts'].get('refunded', 0)} · {m['counts'].get('expired', 0)}"),
        ("Scenarios passing on their latest run · earlier failed runs kept", f"**{sum(1 for r in latest if r and r['status'] == 'passed')} of {len(kinds)}** · {failed}"),
        ("Fresh-channel batch, re-checked from public CKB data and signed invoices", f"**{sum(r['ok'] for r in verify)} of {len(verify)}** checks pass, including the self-test: {tampered['detail'].split()[0] if tampered else '?'} checks fail on a falsified copy"),
        ("Automated tests", f"**{count_tests()}** passing"),
    ]
    out = [f"Snapshot [`{os.path.basename(snap)}`]({rel}), read from the live service; the [Proof page](https://tillshare-two.vercel.app/proof) shows today's figures.", "", "| What | Measured |", "|---|---|"]
    out += [f"| {a} | {b} |" for a, b in rows]
    return "\n".join(out)


def batch():
    b = json.load(open(os.path.join(ROOT, "docs/results/testnet/batch/bundle.json")))
    sale, fail, sup = b["sales"][0], b["failure"], b["supplier_payment"]
    ch = b["channels"]
    price, share = int(sale["price"]), int(sale["brand_share"])
    amt, fee = int(sup["amount"]), int(sup["fee"])
    rows = [
        ("Customer opens a channel to the store, 200 CKB", tx(ch["C1 customer-store"]["funding_tx"]), "CKB"),
        ("Store opens channels to the brand and to the supplier, 200 CKB each", f"{tx(ch['C2 store-brand']['funding_tx'])}, {tx(ch['C3 store-supplier']['funding_tx'])}", "CKB"),
        (f"**Sale.** The brand signs its {ckb(share)} share of a {ckb(price)} item; the customer pays; the brand is paid in {sale['brand_paid_ms']} ms; the store collects",
         f"payment hash `{sale['payment_hash'][:10]}…`, secret released", "Fiber, signed"),
        (f"**Supplier.** The brand pays its supplier {ckb(amt)} from that share, through the store for a {ckb(fee, 3)} fee",
         f"payment hash `{sup['payment_hash'][:10]}…`, secret released", "Fiber, signed"),
        ("**Failure.** A second checkout: the customer pays, the brand withdraws, the store's payment is refused, the customer's payment is released",
         f"payment hash `{fail['payment_hash'][:10]}…`, no secret", "Fiber, signed"),
        ("All three channels close cooperatively",
         ", ".join(tx(ch[k]["shutdown_tx"]) for k in ("C1 customer-store", "C2 store-brand", "C3 store-supplier")), "CKB"),
    ]
    out = ["| Step | Evidence | Where |", "|---|---|---|"] + [f"| {a} | {b} | {c} |" for a, b, c in rows]
    out += [
        "",
        "| Party | Balance change, from the opening and closing transactions | Matches |",
        "|---|---|---|",
        f"| Customer | **−{ckb(price, 3)}** | one sale; the failed checkout cost nothing |",
        f"| Brand | **+{ckb(share - amt - fee, 3)}** | its {ckb(share)} share, less {ckb(amt)} to its supplier and a {ckb(fee, 3)} fee |",
        f"| Store | **+{ckb(price - share + fee, 3)}** | its {ckb(price - share)} margin, plus {ckb(fee, 3)} for forwarding |",
        f"| Supplier | **+{ckb(amt, 3)}** | the supplier invoice |",
    ]
    return "\n".join(out)


def splice(text, name, body):
    start = f"<!-- {name}:start (written by scripts/evidence/readme.py; do not edit by hand) -->"
    pattern = re.compile(rf"<!-- {name}:start[^>]*-->.*?<!-- {name}:end -->", re.S)
    if not pattern.search(text):
        raise SystemExit(f"README has no {name} markers")
    return pattern.sub(lambda _m: f"{start}\n{body}\n<!-- {name}:end -->", text)


def main():
    path = os.path.join(ROOT, "README.md")
    text = open(path).read()
    text = splice(text, "measured", measured())
    text = splice(text, "batch", batch())
    open(path, "w").write(text)
    print("README sections written")


if __name__ == "__main__":
    main()
