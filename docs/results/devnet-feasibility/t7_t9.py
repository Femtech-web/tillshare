"""T7 liquidity limits and concurrency, T8 repeated sales + brand-to-upstream value cycle, T9 independent proof."""
import threading
from lib import *

results = []
def result(name, passed, detail):
    results.append({"test": name, "pass": passed, "detail": detail})
    print(("PASS " if passed else "FAIL ") + name + " :: " + json.dumps(detail, default=str)[:900])

FINAL = 160 * 60 * 1000 + 4 * HOUR + SAFETY_MS + HOUR

def local(node, peer):
    c = call(node, "list_channels", {"pubkey": PK[peer]})["channels"][0]
    return i(c["local_balance"]) / CKB

def sale_parts(brand, oid, share, retail):
    auth = brand_authorization(brand, oid, "SKU-" + oid, 1, share, retail)
    ph = auth["invoice"]["data"]["payment_hash"]
    return auth, ph, retailer_invoice(ph, retail, oid, FINAL)

def collect(auth, ph):
    inc = [x for x in tlcs("B", "H") if x["payment_hash"] == ph][0]
    ok, r = try_call("B", "send_payment", {"invoice": auth["invoice_address"], "tlc_expiry_limit": h(i(inc["expiry"]) - now_ms() - SAFETY_MS)})
    if not ok:
        return "Rejected", r
    ok, (s, rr) = wait_pay("B", ph, {"Success", "Failed"}, timeout=30)
    if s == "Success":
        call("B", "settle_invoice", {"payment_hash": ph, "payment_preimage": rr["payment_preimage"]})
    return s, rr

# ---- T7a: brand share larger than the retailer's outgoing liquidity.
b_local = local("B", "H")
auth, ph, rinv = sale_parts("C", "ORD-L1", round(b_local + 50), round(b_local + 70))
call("A", "send_payment", {"invoice": rinv["invoice_address"], "tlc_expiry_limit": h(24 * HOUR)})
wait_inv("B", ph, {"Received"})
s, r = collect(auth, ph)
call("B", "cancel_invoice", {"payment_hash": ph}); call("C", "cancel_invoice", {"payment_hash": ph})
ok, (sa, _) = wait_pay("A", ph, {"Failed", "Success"})
result("T7a brand share above retailer outgoing liquidity: refused before any money moves, customer refunded",
       s != "Success" and sa == "Failed", {"retailer_local": b_local, "brand_share": round(b_local + 50), "brand_leg": s,
                                            "error": r.get("failed_error") if isinstance(r, dict) else r, "customer": sa})

# ---- T7b: concurrency. N sales held at once; how many brand legs can be in flight from one channel?
N = 12
b_local = local("B", "H")
sales = [sale_parts("C" if k % 2 == 0 else "C2", f"ORD-P{k}", 80, 100) for k in range(N)]
for auth, ph, rinv in sales:
    call("A", "send_payment", {"invoice": rinv["invoice_address"], "tlc_expiry_limit": h(24 * HOUR)})
for auth, ph, rinv in sales:
    wait_inv("B", ph, {"Received"})
held = sum(1 for _, ph, _ in sales if inv_status("B", ph) == "Received")
# Send every brand leg at once but do NOT settle yet, so brand legs stay simultaneous.
first = {}
def leg(auth, ph):
    inc = [x for x in tlcs("B", "H") if x["payment_hash"] == ph][0]
    ok, r = try_call("B", "send_payment", {"invoice": auth["invoice_address"], "tlc_expiry_limit": h(i(inc["expiry"]) - now_ms() - SAFETY_MS)})
    if ok:
        okw, (s, rr) = wait_pay("B", ph, {"Success", "Failed"}, timeout=30)
        first[ph] = (s, rr)
    else:
        first[ph] = ("Rejected", r)
t0 = now_ms()
th = [threading.Thread(target=leg, args=(a, p)) for a, p, _ in sales]
[t.start() for t in th]; [t.join() for t in th]
ok_first = [p for p, (s, _) in first.items() if s == "Success"]
mid_local = local("B", "H")
# Settle the ones that succeeded, then retry the rest (pipelined); count rounds.
for auth, ph, _ in sales:
    if ph in ok_first:
        call("B", "settle_invoice", {"payment_hash": ph, "payment_preimage": first[ph][1]["payment_preimage"]})
rounds, pending = 1, [(a, p) for a, p, _ in sales if p not in ok_first]
while pending and rounds < 5:
    time.sleep(0.3); rounds += 1
    nxt = []
    for auth, ph in pending:
        s, r = collect(auth, ph)
        if s != "Success":
            nxt.append((auth, ph))
    pending = nxt
done = sum(1 for _, ph, _ in sales if wait_pay("A", ph, {"Success", "Failed"}, timeout=20)[1][0] == "Success")
elapsed = now_ms() - t0
result("T7b concurrency bounded by retailer outgoing liquidity; pipelining completes every sale",
       done == N, {"sales": N, "held_simultaneously": held, "retailer_local_before": b_local,
                   "brand_legs_succeeded_simultaneously": len(ok_first), "predicted_max": int(b_local // 80.08),
                   "first_wave_errors": sorted({(r.get("failed_error") if isinstance(r, dict) else str(r))[:90] for p, (s, r) in first.items() if s != "Success"}),
                   "retailer_local_with_legs_in_flight": mid_local, "rounds": rounds, "completed": done, "elapsed_ms": elapsed})

# ---- T8: repeated sales from pre-existing channels, then the brand pays its own supplier from proceeds.
snap0 = balances()
seq = []
for k in range(10):
    brand = "C" if k % 3 else "C2"
    auth, ph, rinv = sale_parts(brand, f"ORD-S{k}", 80, 100)
    t0 = now_ms()
    call("A", "send_payment", {"invoice": rinv["invoice_address"], "tlc_expiry_limit": h(24 * HOUR)})
    wait_inv("B", ph, {"Received"})
    s, r = collect(auth, ph)
    ok, (sa, ra) = wait_pay("A", ph, {"Success", "Failed"})
    seq.append({"k": k, "brand": brand, "hash": ph, "brand_leg": s, "customer": sa, "ms": now_ms() - t0,
                "retailer_local": local("B", "H"), "hub_to_retailer_local": local("H", "B")})
snap1 = balances()
ms = sorted(x["ms"] for x in seq)
result("T8a 10 sequential sales on existing channels, no top-ups", all(x["customer"] == "Success" for x in seq),
       {"median_ms": ms[len(ms) // 2], "max_ms": ms[-1], "retailer_local_trajectory": [x["retailer_local"] for x in seq],
        "hub_side_of_retailer_channel": [x["hub_to_retailer_local"] for x in seq]})

c_before, d_before = local("C", "H"), local("D", "H")
hub_c_before = local("H", "C")
upstream = call("D", "new_invoice", {"amount": h(500 * CKB), "currency": "Fibd", "description": json.dumps({"po": "PO-LEATHER-01"}),
                                     "expiry": h(900), "hash_algorithm": "sha256"})
uph = upstream["invoice"]["data"]["payment_hash"]
call("C", "send_payment", {"invoice": upstream["invoice_address"]})
ok, (su, ru) = wait_pay("C", uph, {"Success", "Failed"})
c_after, d_after, hub_c_after = local("C", "H"), local("D", "H"), local("H", "C")
result("T8b brand pays its upstream supplier from sale proceeds only (brand channel started with zero spendable)",
       su == "Success", {"upstream_hash": uph, "brand_local_before": c_before, "brand_local_after": c_after, "fee": i(ru["fee"]) / CKB,
                         "upstream_local_before": d_before, "upstream_local_after": d_after,
                         "brand_inbound_capacity_before": hub_c_before, "brand_inbound_capacity_after": hub_c_after})
record("T8", {"seq": seq, "snap_before": snap0, "snap_after": snap1, "upstream": {"hash": uph, "status": su}})

# ---- T9: independent verification of one sale by a node that took no part in it.
t1 = [json.loads(l) for l in open(EVIDENCE) if '"T1_core_sale"' in l][-1]
def verify_bundle(bundle, verifier="D"):
    checks = {}
    okb, bi = try_call(verifier, "parse_invoice", {"invoice": bundle["brand_invoice"]})
    okr, ri = try_call(verifier, "parse_invoice", {"invoice": bundle["retailer_invoice"]})
    checks["brand_invoice_signature_valid"] = okb
    checks["retailer_invoice_signature_valid"] = okr
    if not (okb and okr):
        return False, checks
    bi, ri = bi["invoice"], ri["invoice"]
    ba, ra = attrs(bi), attrs(ri)
    terms = json.loads(ba["description"])
    checks["signed_by_registered_brand"] = ba["payee_public_key"] == bundle["brand_pubkey"]
    checks["retailer_matches_terms"] = ra["payee_public_key"] == terms["retailer"]
    checks["same_hash"] = bi["data"]["payment_hash"] == ri["data"]["payment_hash"]
    checks["preimage_opens_hash"] = sha256_hex(bundle["preimage"]) == bi["data"]["payment_hash"]
    checks["brand_amount"] = i(bi["amount"]) / CKB
    checks["retail_amount_matches_terms"] = i(ri["amount"]) == i(terms["retail_amount"])
    checks["order"] = terms["order"]
    ok = all(v for k, v in checks.items() if isinstance(v, bool))
    return ok, checks
bundle = {"brand_invoice": t1["brand_invoice"], "retailer_invoice": t1["retailer_invoice"], "preimage": t1["preimage"], "brand_pubkey": PK["C"]}
ok, checks = verify_bundle(bundle)
node_state = {"brand_node_invoice": inv_status("C", t1["payment_hash"]), "retailer_node_invoice": inv_status("B", t1["payment_hash"])}
result("T9a proof bundle verifies on an uninvolved node", ok and node_state["brand_node_invoice"] == "Paid", {**checks, **node_state})
bad = dict(bundle, preimage="0x" + "00" * 32)
okx, cx = verify_bundle(bad)
result("T9b wrong preimage fails verification", not okx, {"preimage_opens_hash": cx.get("preimage_opens_hash")})
s = bundle["brand_invoice"]; flip = s[:60] + ("q" if s[60] != "q" else "p") + s[61:]
okt, ct = verify_bundle(dict(bundle, brand_invoice=flip))
result("T9c tampered brand invoice fails verification", not okt, ct)
other = [json.loads(l) for l in open(EVIDENCE) if '"T5a"' in l][-1]
okm, cm = verify_bundle(dict(bundle, preimage=other["preimage"]))
result("T9d preimage from a different sale does not verify this sale", not okm, {"preimage_opens_hash": cm.get("preimage_opens_hash")})

record("T7_T9_results", {"results": results})
print(f"\n{sum(r['pass'] for r in results)}/{len(results)} passed")
