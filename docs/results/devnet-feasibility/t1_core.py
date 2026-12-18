"""T1: one protected sale, end to end, with every intermediate state recorded."""
from lib import *

before = balances()
hub_delta = i(next(c for c in call("H", "list_channels", {"pubkey": PK["C"]})["channels"])["tlc_expiry_delta"])
brand_final = 160 * 60 * 1000
retail_final = brand_final + hub_delta + SAFETY_MS + HOUR

t = {"t0": now_ms()}
auth = brand_authorization("C", "ORD-T1", "TOTE-BLK", 1, 80, 100)
H = auth["invoice"]["data"]["payment_hash"]
rinv = retailer_invoice(H, 100, "ORD-T1", retail_final)
t["invoices_ready"] = now_ms()
ok, reasons = verify_checkout(auth["invoice_address"], rinv["invoice_address"], {PK["C"]}, hub_delta_ms=hub_delta)
t["verified"] = now_ms()
print("checkout verification:", ok, reasons)

pay = call("A", "send_payment", {"invoice": rinv["invoice_address"]})
t["customer_sent"] = now_ms()
ok_recv, st = wait_inv("B", H, {"Received"})
t["retailer_holds"] = now_ms()
print("retailer invoice:", st, "| customer payment:", pay_status("A", H)[0])

incoming = [x for x in tlcs("B", "H") if x["payment_hash"] == H]
print("incoming TLC at retailer:", json.dumps(incoming))
in_expiry = i(incoming[0]["expiry"])

# Guard: the outgoing TLC must expire safely before the incoming one.
projected_out = now_ms() + brand_final + hub_delta
margin = in_expiry - projected_out
print(f"projected margin incoming-outgoing = {margin/HOUR:.2f} h (required {SAFETY_MS/HOUR:.2f} h)")
assert margin >= SAFETY_MS, "guard: refuse to pay brand"

ok_prem, prem = try_call("B", "settle_invoice", {"payment_hash": H, "payment_preimage": "0x" + secrets.token_hex(32)})
print("premature settle with guessed preimage:", ok_prem, prem)

out = call("B", "send_payment", {"invoice": auth["invoice_address"], "tlc_expiry_limit": h(in_expiry - now_ms() - SAFETY_MS)})
t["brand_payment_sent"] = now_ms()
time.sleep(0.05)
offered = [x for x in tlcs("B", "H") if x["payment_hash"] == H and x not in incoming]
ok_out, (out_status, out_res) = wait_pay("B", H, {"Success", "Failed"})
t["brand_paid"] = now_ms()
print("brand payment:", out_status, "fee", i(out_res["fee"]) / CKB if out_res else None)
print("brand invoice:", inv_status("C", H))
print("retailer's own invoice after learning preimage (before settle):", inv_status("B", H))
print("offered TLC snapshot:", json.dumps(offered))
R = out_res["payment_preimage"]
print("preimage", R, "sha256 matches hash:", sha256_hex(R) == H)

call("B", "settle_invoice", {"payment_hash": H, "payment_preimage": R})
t["retailer_settled"] = now_ms()
ok_a, (a_status, a_res) = wait_pay("A", H, {"Success", "Failed"})
t["customer_success"] = now_ms()
print("customer payment:", a_status, "fee", i(a_res["fee"]) / CKB)
time.sleep(1)
after = balances()

timings = {k: v - t["t0"] for k, v in t.items()}
print("timings ms:", timings)
record("T1_core_sale", {"payment_hash": H, "preimage": R, "brand_invoice": auth["invoice_address"],
                        "retailer_invoice": rinv["invoice_address"], "incoming_tlc": incoming,
                        "offered_tlc": offered, "margin_ms": margin, "hub_delta_ms": hub_delta,
                        "retail_final_ms": retail_final, "brand_final_ms": brand_final,
                        "premature_settle": [ok_prem, prem], "timings_ms": timings,
                        "customer_fee": i(a_res["fee"]), "retailer_fee": i(out_res["fee"]),
                        "before": before, "after": after})
for k in ("A", "B", "C", "H"):
    print(k, "before", before[k], "\n  after ", after[k])
