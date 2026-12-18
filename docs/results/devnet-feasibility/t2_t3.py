"""T2 expiry margins on real TLCs; T3 authorization attacks."""
from lib import *

results = []
def result(name, passed, detail):
    results.append({"test": name, "pass": passed, "detail": detail})
    print(("PASS " if passed else "FAIL ") + name + " :: " + json.dumps(detail, default=str)[:600])

hub_delta = 4 * HOUR
brand_final = 160 * 60 * 1000
retail_final = brand_final + hub_delta + SAFETY_MS + HOUR
cap = 24 * HOUR  # customer caps how long its money can be locked

# ---- T2: brand uses a hold invoice here only so the in-flight TLCs can be observed.
R = "0x" + secrets.token_hex(32); Hh = sha256_hex(R)
terms = {"v": 1, "order": "ORD-T2", "sku": "TOTE-BLK", "qty": 1, "retailer": PK["B"], "retail_amount": hex(100 * CKB), "asset": "CKB"}
auth = call("C", "new_invoice", {"amount": h(80 * CKB), "currency": "Fibd", "payment_hash": Hh, "hash_algorithm": "sha256",
                                 "description": json.dumps(terms, separators=(",", ":"), sort_keys=True), "expiry": h(900),
                                 "final_expiry_delta": h(brand_final)})
rinv = retailer_invoice(Hh, 100, "ORD-T2", retail_final)
call("A", "send_payment", {"invoice": rinv["invoice_address"], "tlc_expiry_limit": h(cap)})
wait_inv("B", Hh, {"Received"})
inc = [x for x in tlcs("B", "H") if x["payment_hash"] == Hh][0]
in_exp = i(inc["expiry"])
call("B", "send_payment", {"invoice": auth["invoice_address"], "tlc_expiry_limit": h(in_exp - now_ms() - SAFETY_MS)})
wait_inv("C", Hh, {"Received"})
out = [x for x in tlcs("B", "H") if x["payment_hash"] == Hh and "Outbound" in x["status"]][0]
atC = [x for x in tlcs("C", "H") if x["payment_hash"] == Hh][0]
t = now_ms()
detail = {"incoming_expiry_h": round((in_exp - t) / HOUR, 3), "retailer_outgoing_expiry_h": round((i(out["expiry"]) - t) / HOUR, 3),
          "brand_incoming_expiry_h": round((i(atC["expiry"]) - t) / HOUR, 3), "margin_h": round((in_exp - i(out["expiry"])) / HOUR, 3),
          "required_margin_h": SAFETY_MS / HOUR, "customer_lock_cap_h": cap / HOUR}
result("T2 actual TLC margin >= safety", in_exp - i(out["expiry"]) >= SAFETY_MS, detail)
call("C", "settle_invoice", {"payment_hash": Hh, "payment_preimage": R})
ok, (s, r) = wait_pay("B", Hh, {"Success", "Failed"})
call("B", "settle_invoice", {"payment_hash": Hh, "payment_preimage": r["payment_preimage"]})
ok, (s2, _) = wait_pay("A", Hh, {"Success", "Failed"})
result("T2 sale completes with capped customer lock", s == "Success" and s2 == "Success", {"brand_leg": s, "customer": s2, "hash": Hh})
record("T2", {"hash": Hh, "incoming": inc, "outgoing": out, "at_brand": atC, **detail})

# ---- T2b: retailer misconfigures a short hold window; guard must refuse to pay the brand.
auth = brand_authorization("C", "ORD-T2b", "TOTE-BLK", 1, 80, 100)
Hb = auth["invoice"]["data"]["payment_hash"]
short = retailer_invoice(Hb, 100, "ORD-T2b", 3 * HOUR)
okv, why = verify_checkout(auth["invoice_address"], short["invoice_address"], {PK["C"]}, hub_delta_ms=hub_delta)
call("A", "send_payment", {"invoice": short["invoice_address"], "tlc_expiry_limit": h(4 * HOUR)})
wait_inv("B", Hb, {"Received"})
inc = [x for x in tlcs("B", "H") if x["payment_hash"] == Hb][0]
projected = now_ms() + brand_final + hub_delta
guard_refuses = i(inc["expiry"]) - projected < SAFETY_MS
call("B", "cancel_invoice", {"payment_hash": Hb})
ok, (s, _) = wait_pay("A", Hb, {"Failed", "Success"})
result("T2b checkout flags short window AND retailer guard refuses, customer refunded",
       (not okv) and guard_refuses and s == "Failed",
       {"checkout_reasons": why, "incoming_expiry_h": round((i(inc["expiry"]) - now_ms()) / HOUR, 2), "customer": s, "brand_invoice": inv_status("C", Hb)})
call("C", "cancel_invoice", {"payment_hash": Hb})

# ---- T3 attacks
reg = {PK["C"], PK["C2"]}
auth = brand_authorization("C", "ORD-T3", "TOTE-BLK", 1, 80, 100)
H3 = auth["invoice"]["data"]["payment_hash"]

# S1 substitution: retailer issues an invoice with its own secret.
fake = call("B", "new_invoice", {"amount": h(100 * CKB), "currency": "Fibd", "description": json.dumps({"order": "ORD-T3"}),
                                 "expiry": h(900), "final_expiry_delta": h(retail_final), "hash_algorithm": "sha256"})
okv, why = verify_checkout(auth["invoice_address"], fake["invoice_address"], reg, hub_delta_ms=hub_delta)
result("S1 substitution rejected by checkout", not okv, why)
# What happens if a customer skips verification: the retailer collects and the brand gets nothing.
fh = fake["invoice"]["data"]["payment_hash"]
call("A", "send_payment", {"invoice": fake["invoice_address"]})
ok, (s, _) = wait_pay("A", fh, {"Success", "Failed"})
result("S1b unverified payment: retailer collects, brand unpaid (boundary of the guarantee)", s == "Success" and inv_status("C", H3) == "Open",
       {"customer": s, "brand_authorization": inv_status("C", H3), "note": "protection requires the verifying checkout"})

# S2 wrong retailer: hub node issues an invoice with the genuine hash.
wrong = retailer_invoice(H3, 100, "ORD-T3", retail_final, node="H")
okv, why = verify_checkout(auth["invoice_address"], wrong["invoice_address"], reg, hub_delta_ms=hub_delta)
result("S2 invoice from unauthorised retailer rejected", not okv, why)
call("H", "cancel_invoice", {"payment_hash": H3})

# S4 altered quantity / amount: same hash, triple the price.
inflated = retailer_invoice(H3, 300, "ORD-T3", retail_final)
okv, why = verify_checkout(auth["invoice_address"], inflated["invoice_address"], reg, hub_delta_ms=hub_delta)
result("S4 altered quantity/amount rejected", not okv, why)
call("B", "cancel_invoice", {"payment_hash": H3})

# S8 duplicate invoice for one hash on one node.
ok8, r8 = try_call("B", "new_invoice", {"amount": h(100 * CKB), "currency": "Fibd", "payment_hash": H3, "hash_algorithm": "sha256",
                                         "expiry": h(900), "final_expiry_delta": h(retail_final)})
result("S8 second invoice for the same hash on the same node refused", not ok8, r8)

# S7 asset mismatch: UDT invoice against a CKB authorization.
udt = {"code_hash": "0x50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95", "hash_type": "data2", "args": "0x" + "11" * 32}
auth7 = brand_authorization("C", "ORD-S7", "TOTE-BLK", 1, 80, 100)
H7 = auth7["invoice"]["data"]["payment_hash"]
ok7, inv7 = try_call("B", "new_invoice", {"amount": h(100 * CKB), "currency": "Fibd", "payment_hash": H7, "hash_algorithm": "sha256",
                                          "expiry": h(900), "final_expiry_delta": h(retail_final), "udt_type_script": udt})
if ok7:
    okv, why = verify_checkout(auth7["invoice_address"], inv7["invoice_address"], reg, hub_delta_ms=hub_delta)
    result("S7 asset mismatch rejected", not okv, why)
    call("B", "cancel_invoice", {"payment_hash": H7})
else:
    result("S7 asset mismatch (node refused UDT invoice)", True, inv7)
call("C", "cancel_invoice", {"payment_hash": H7})

# S5 expired authorization.
auth5 = brand_authorization("C", "ORD-S5", "TOTE-BLK", 1, 80, 100, expiry_s=3)
H5 = auth5["invoice"]["data"]["payment_hash"]
r5 = retailer_invoice(H5, 100, "ORD-S5", retail_final)
time.sleep(4.5)
okv, why = verify_checkout(auth5["invoice_address"], r5["invoice_address"], reg, hub_delta_ms=hub_delta)
call("A", "send_payment", {"invoice": r5["invoice_address"]})
wait_inv("B", H5, {"Received"})
okp, rp = try_call("B", "send_payment", {"invoice": auth5["invoice_address"]})
learned = False
if okp:
    ok, (s, r) = wait_pay("B", H5, {"Success", "Failed"})
    learned = s == "Success"
call("B", "cancel_invoice", {"payment_hash": H5})
ok, (sa, _) = wait_pay("A", H5, {"Failed", "Success"})
result("S5 expired authorization: checkout rejects, retailer cannot obtain preimage, customer refunded",
       (not okv) and not learned and sa == "Failed", {"checkout": why, "retailer_pay_attempt": rp if not okp else "sent", "preimage_learned": learned, "customer": sa})

# S6 underpayment: retailer sends 70 against an 80 authorization.
auth6 = brand_authorization("C", "ORD-S6", "TOTE-BLK", 1, 80, 100)
H6 = auth6["invoice"]["data"]["payment_hash"]
r6 = retailer_invoice(H6, 100, "ORD-S6", retail_final)
call("A", "send_payment", {"invoice": r6["invoice_address"]})
wait_inv("B", H6, {"Received"})
oku, ru = try_call("B", "send_payment", {"target_pubkey": PK["C"], "amount": h(70 * CKB), "payment_hash": H6})
under_learned = False
if oku:
    ok, (su, rr) = wait_pay("B", H6, {"Success", "Failed"})
    under_learned = su == "Success"
    under = {"status": su, "error": rr.get("failed_error") if rr else None}
else:
    under = ru
st6 = inv_status("C", H6)
okm, rm = try_call("B", "send_payment", {"invoice": auth6["invoice_address"], "amount": h(70 * CKB)})
result("S6 underpayment refused by brand node; no preimage released", (not under_learned) and st6 == "Open",
       {"underpay_attempt": under, "brand_invoice": st6, "invoice_amount_override": rm if not okm else "accepted?!"})
# Now pay correctly; the sale still completes.
call("B", "send_payment", {"invoice": auth6["invoice_address"]})
ok, (s, r) = wait_pay("B", H6, {"Success", "Failed"}, timeout=20)
if s == "Success":
    call("B", "settle_invoice", {"payment_hash": H6, "payment_preimage": r["payment_preimage"]})
ok, (sa, _) = wait_pay("A", H6, {"Success", "Failed"})
result("S6b correct payment after refused underpayment completes", s == "Success" and sa == "Success", {"brand_leg": s, "customer": sa})

# S3 replay of a completed sale (T1's authorization).
t1 = [json.loads(l) for l in open(EVIDENCE) if '"T1_core_sale"' in l][-1]
H1 = t1["payment_hash"]
okv, why = verify_checkout(t1["brand_invoice"], t1["retailer_invoice"], reg, hub_delta_ms=hub_delta)
result("S3a replayed authorization rejected by checkout (brand reports Paid)", not okv, why)
okr, rr = try_call("A", "send_payment", {"invoice": t1["retailer_invoice"]})
result("S3b same customer cannot pay a completed invoice twice", not okr, rr)
okh, rh = try_call("H", "send_payment", {"invoice": t1["retailer_invoice"]})
hs = None
if okh:
    ok, (hs, hr) = wait_pay("H", H1, {"Success", "Failed"}, timeout=20)
result("S3c a second payer cannot pay an already-paid retailer invoice", (not okh) or hs == "Failed",
       {"accepted_by_payer_node": okh, "result": rh if not okh else hs})

record("T2_T3_results", {"results": results})
print(f"\n{sum(r['pass'] for r in results)}/{len(results)} passed")
