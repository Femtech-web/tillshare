import hashlib, json, os, secrets, sys, time
from rpc import *

HERE = os.path.dirname(os.path.abspath(__file__))
PK = json.load(open(os.path.join(HERE, "pubkeys.json")))
WHO = {v: k for k, v in PK.items()}
EVIDENCE = os.path.join(HERE, "evidence.jsonl")
HOUR = 3600 * 1000
SAFETY_MS = 4 * HOUR + 30 * 60 * 1000  # mainnet commitment delay (1 epoch ~4h) + 30 min buffer


def now_ms():
    return int(time.time() * 1000)


def record(kind, data):
    data = {"kind": kind, "at": now_ms(), **data}
    with open(EVIDENCE, "a") as f:
        f.write(json.dumps(data) + "\n")
    return data


def attrs(inv):
    out = {}
    for a in inv["data"]["attrs"]:
        out.update(a)
    return out


def balances(nodes=None):
    snap = {}
    for k in nodes or PORTS:
        ok, r = try_call(k, "list_channels", {})
        if not ok:
            snap[k] = "offline"
            continue
        snap[k] = {
            WHO.get(c["pubkey"], "?"): {
                "local": i(c["local_balance"]) / CKB,
                "remote": i(c["remote_balance"]) / CKB,
                "offered": i(c["offered_tlc_balance"]) / CKB,
                "received": i(c["received_tlc_balance"]) / CKB,
                "tlcs": len(c["pending_tlcs"]),
            }
            for c in r["channels"]
        }
    return snap


def tlcs(node, peer):
    for c in call(node, "list_channels", {"pubkey": PK[peer]})["channels"]:
        return c["pending_tlcs"]
    return []


def wait_until(fn, timeout=30, interval=0.05):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        ok, last = fn()
        if ok:
            return True, last
        time.sleep(interval)
    return False, last


def inv_status(node, ph):
    ok, r = try_call(node, "get_invoice", {"payment_hash": ph})
    return r["status"] if ok else f"ERR {r}"


def pay_status(node, ph):
    ok, r = try_call(node, "get_payment", {"payment_hash": ph})
    return (r["status"], r) if ok else (f"ERR {r}", None)


def wait_inv(node, ph, want, timeout=30):
    return wait_until(lambda: ((s := inv_status(node, ph)) in want, s), timeout)


def wait_pay(node, ph, want, timeout=30):
    def f():
        s, r = pay_status(node, ph)
        return s in want, (s, r)
    return wait_until(f, timeout)


def brand_authorization(brand, order_id, sku, qty, brand_amount, retail_amount, retailer="B",
                        expiry_s=900, final_delta_ms=None, udt=None):
    """The brand signs the sale authorization as an ordinary Fiber invoice: amount, hash,
    expiry, asset and payee key are signed by the brand node; the order terms ride in the
    signed description."""
    terms = {"v": 1, "order": order_id, "sku": sku, "qty": qty, "retailer": PK[retailer],
             "retail_amount": hex(int(retail_amount * CKB)), "asset": "CKB" if udt is None else udt}
    params = {"amount": h(int(brand_amount * CKB)), "currency": "Fibd",
              "description": json.dumps(terms, separators=(",", ":"), sort_keys=True),
              "expiry": h(expiry_s), "hash_algorithm": "sha256"}
    if final_delta_ms:
        params["final_expiry_delta"] = h(final_delta_ms)
    if udt:
        params["udt_type_script"] = udt
    return call(brand, "new_invoice", params)


def retailer_invoice(payment_hash, amount, order_id, final_delta_ms, expiry_s=900, node="B", udt=None):
    params = {"amount": h(int(amount * CKB)), "currency": "Fibd", "payment_hash": payment_hash,
              "description": json.dumps({"order": order_id}), "expiry": h(expiry_s),
              "final_expiry_delta": h(final_delta_ms), "hash_algorithm": "sha256"}
    if udt:
        params["udt_type_script"] = udt
    return call(node, "new_invoice", params)


def verify_checkout(brand_invoice_addr, retailer_invoice_addr, brand_registry, payer="A",
                    min_margin_ms=SAFETY_MS, hub_delta_ms=None):
    """Customer-side check, run against the customer's own node. Returns (ok, reasons)."""
    reasons = []
    okb, bi = try_call(payer, "parse_invoice", {"invoice": brand_invoice_addr})
    okr, ri = try_call(payer, "parse_invoice", {"invoice": retailer_invoice_addr})
    if not okb:
        return False, [f"brand invoice rejected by parser: {bi}"]
    if not okr:
        return False, [f"retailer invoice rejected by parser: {ri}"]
    bi, ri = bi["invoice"], ri["invoice"]
    ba, ra = attrs(bi), attrs(ri)
    try:
        terms = json.loads(ba.get("description", ""))
    except Exception:
        return False, ["brand invoice carries no sale terms"]
    if ba.get("payee_public_key") not in brand_registry:
        reasons.append("brand signature key is not a registered brand")
    if terms.get("retailer") != ra.get("payee_public_key"):
        reasons.append("retailer invoice is not from the retailer this sale was authorised for")
    if bi["data"]["payment_hash"] != ri["data"]["payment_hash"]:
        reasons.append("retailer invoice hash differs from the brand authorization (substitution)")
    if i(ri["amount"]) != i(terms.get("retail_amount", "0x0")):
        reasons.append("retail amount differs from the authorised amount/quantity")
    if ba.get("udt_script") != ra.get("udt_script") or (terms.get("asset") == "CKB") != (ra.get("udt_script") is None):
        reasons.append("asset differs from the authorised asset")
    if ba.get("hash_algorithm") != ra.get("hash_algorithm"):
        reasons.append("hash algorithm differs")
    t = now_ms()
    for name, inv, a in (("brand", bi, ba), ("retailer", ri, ra)):
        if i(inv["data"]["timestamp"]) + i(a.get("expiry_time", "0xe10")) * 1000 <= t:
            reasons.append(f"{name} authorization/invoice expired")
    if hub_delta_ms is not None:
        need = i(ba["final_htlc_minimum_expiry_delta"]) + hub_delta_ms + min_margin_ms
        if i(ra["final_htlc_minimum_expiry_delta"]) < need:
            reasons.append(f"retailer hold window too short for a safe supplier payment ({i(ra['final_htlc_minimum_expiry_delta'])} < {need} ms)")
    brand_node = WHO.get(ba.get("payee_public_key"))
    if brand_node:
        st = inv_status(brand_node, bi["data"]["payment_hash"])
        if st != "Open":
            reasons.append(f"brand reports authorization status {st}, not Open (replay or already sold)")
    return not reasons, reasons


def sha256_hex(x):
    return "0x" + hashlib.sha256(bytes.fromhex(x[2:])).hexdigest()
