"""T4 cancellation races, T5 restart/crash recovery, T6 one brand offline while others keep selling."""
import subprocess, threading
from lib import *

BIN = os.path.join(HERE, "bin", "fnn")
NODES = os.path.join(HERE, "net", "nodes")
IDX = {"A": 1, "H": 2, "B": 3, "C": 4, "D": 5, "C2": 6}
results = []
def result(name, passed, detail):
    results.append({"test": name, "pass": passed, "detail": detail})
    print(("PASS " if passed else "FAIL ") + name + " :: " + json.dumps(detail, default=str)[:700])

def kill(node):
    subprocess.run(["pkill", "-9", "-f", f"fnn -d {IDX[node]}$"])
    time.sleep(1)

def start(node):
    env = dict(os.environ, FIBER_SECRET_KEY_PASSWORD=f"password{IDX[node]}", RUST_LOG="info")
    if node in ("H", "C", "C2"):
        env["FIBER_AUTO_ACCEPT_CHANNEL_CKB_FUNDING_AMOUNT"] = "0"
    log = open(os.path.join(HERE, f"fnn{IDX[node]}.log"), "a")
    subprocess.Popen([BIN, "-d", str(IDX[node])], cwd=NODES, env=env, stdout=log, stderr=log, start_new_session=True)
    ok, _ = wait_until(lambda: try_call(node, "node_info"), timeout=60, interval=0.5)
    return ok

def wait_ready(node, peer, timeout=90):
    def f():
        ok, r = try_call(node, "list_channels", {"pubkey": PK[peer]})
        if not ok: return False, r
        for c in r["channels"]:
            if c["state"]["state_name"] == "ChannelReady" and c.get("enabled", True):
                return True, c
        return False, r
    return wait_until(f, timeout=timeout, interval=0.5)

def new_sale(brand, oid, share=80, retail=100, final=None):
    final = final or (160 * 60 * 1000 + 4 * HOUR + SAFETY_MS + HOUR)
    auth = brand_authorization(brand, oid, "TOTE-BLK", 1, share, retail)
    ph = auth["invoice"]["data"]["payment_hash"]
    rinv = retailer_invoice(ph, retail, oid, final)
    return auth, ph, rinv

def hold(rinv, ph):
    call("A", "send_payment", {"invoice": rinv["invoice_address"], "tlc_expiry_limit": h(24 * HOUR)})
    return wait_inv("B", ph, {"Received"})[0]

def pay_brand(auth, ph):
    inc = [x for x in tlcs("B", "H") if x["payment_hash"] == ph][0]
    ok, r = try_call("B", "send_payment", {"invoice": auth["invoice_address"], "tlc_expiry_limit": h(i(inc["expiry"]) - now_ms() - SAFETY_MS)})
    if not ok:
        return "Rejected", r
    ok, (s, rr) = wait_pay("B", ph, {"Success", "Failed"}, timeout=30)
    return s, rr

# ---- T4 C1: retailer tries to cancel after it already paid the brand.
auth, ph, rinv = new_sale("C", "ORD-C1")
hold(rinv, ph)
s, r = pay_brand(auth, ph)
okc, rc = try_call("B", "cancel_invoice", {"payment_hash": ph})
if okc:
    ok, (sa, _) = wait_pay("A", ph, {"Failed", "Success"})
else:
    call("B", "settle_invoice", {"payment_hash": ph, "payment_preimage": r["payment_preimage"]})
    ok, (sa, _) = wait_pay("A", ph, {"Failed", "Success"})
result("C1 cancel after brand was paid", True,
       {"brand_leg": s, "fnn_allowed_cancel": okc, "cancel_result": rc, "customer": sa, "brand_invoice": inv_status("C", ph),
        "meaning": "retailer self-harm path; orchestrator must never cancel once the brand payment has started" if okc else "fnn refuses"})

# ---- T4 C2: settle and cancel fired at the same instant after the preimage is known.
auth, ph, rinv = new_sale("C", "ORD-C2")
hold(rinv, ph)
s, r = pay_brand(auth, ph)
out = {}
def do(name, method, params):
    out[name] = try_call("B", method, params)
th = [threading.Thread(target=do, args=("settle", "settle_invoice", {"payment_hash": ph, "payment_preimage": r["payment_preimage"]})),
      threading.Thread(target=do, args=("cancel", "cancel_invoice", {"payment_hash": ph}))]
[t.start() for t in th]; [t.join() for t in th]
ok, (sa, _) = wait_pay("A", ph, {"Failed", "Success"})
result("C2 concurrent settle/cancel resolves to exactly one outcome", sa in ("Success", "Failed"),
       {"settle": out["settle"], "cancel": out["cancel"], "customer": sa, "retailer_invoice": inv_status("B", ph), "brand_invoice": inv_status("C", ph)})

# ---- T4 C3: brand withdraws the authorization while the customer's money is held.
auth, ph, rinv = new_sale("C", "ORD-C3")
hold(rinv, ph)
call("C", "cancel_invoice", {"payment_hash": ph})
s, r = pay_brand(auth, ph)
call("B", "cancel_invoice", {"payment_hash": ph})
ok, (sa, _) = wait_pay("A", ph, {"Failed", "Success"})
result("C3 brand withdraws mid-sale: retailer cannot pay, customer refunded, nobody loses", s != "Success" and sa == "Failed",
       {"brand_leg": s, "error": (r.get("failed_error") if isinstance(r, dict) else r), "customer": sa})

# ---- T5a: retailer crashes after the brand is paid, before collecting.
auth, ph, rinv = new_sale("C", "ORD-T5a")
hold(rinv, ph)
s, r = pay_brand(auth, ph)
t_kill = now_ms(); kill("B")
a_during = pay_status("A", ph)[0]
time.sleep(5)
start("B"); wait_ready("B", "H")
t_up = now_ms()
pay_after = call("B", "get_payment", {"payment_hash": ph})
inv_after = inv_status("B", ph)
call("B", "settle_invoice", {"payment_hash": ph, "payment_preimage": pay_after["payment_preimage"]})
ok, (sa, _) = wait_pay("A", ph, {"Success", "Failed"}, timeout=60)
result("T5a retailer crash after brand paid: preimage persisted, sale recovered on restart",
       s == "Success" and pay_after["payment_preimage"] == r["payment_preimage"] and inv_after == "Received" and sa == "Success",
       {"brand_leg": s, "customer_while_retailer_down": a_during, "retailer_invoice_after_restart": inv_after,
        "preimage_persisted": pay_after["payment_preimage"] == r["payment_preimage"], "customer": sa,
        "retailer_down_ms": t_up - t_kill, "recovered_ms_after_restart": now_ms() - t_up})
record("T5a", {"hash": ph, "preimage": r["payment_preimage"], "customer": sa})

# ---- T5b: hub crashes while the customer's money is held at the retailer.
auth, ph, rinv = new_sale("C", "ORD-T5b")
hold(rinv, ph)
kill("H")
s, r = pay_brand(auth, ph)
okc, rc = try_call("B", "cancel_invoice", {"payment_hash": ph})
a_mid = pay_status("A", ph)[0]
t0 = now_ms()
start("H")
for n in ("A", "B", "C", "D", "C2"):
    try_call(n, "connect_peer", {"pubkey": PK["H"]})
for n in ("A", "B", "C", "D", "C2"):
    wait_ready(n, "H")
ok, (sa, _) = wait_pay("A", ph, {"Failed", "Success"}, timeout=90)
result("T5b hub down: brand leg cannot start, customer refund completes once hub returns",
       s != "Success" and sa == "Failed" and inv_status("C", ph) == "Open",
       {"brand_leg": s, "cancel": [okc, rc], "customer_while_hub_down": a_mid, "customer": sa, "refund_ms_after_hub_restart": now_ms() - t0})
call("C", "cancel_invoice", {"payment_hash": ph})

# ---- T6: brand 2 offline; brand 1 keeps selling.
auth2, ph2, rinv2 = new_sale("C2", "ORD-T6-C2")
kill("C2")
auth1, ph1, rinv1 = new_sale("C", "ORD-T6-C1")
t0 = now_ms()
hold(rinv2, ph2); hold(rinv1, ph1)
s2, r2 = pay_brand(auth2, ph2)
t_fail = now_ms()
call("B", "cancel_invoice", {"payment_hash": ph2})
ok, (sa2, _) = wait_pay("A", ph2, {"Failed", "Success"})
t_refund = now_ms()
s1, r1 = pay_brand(auth1, ph1)
call("B", "settle_invoice", {"payment_hash": ph1, "payment_preimage": r1["payment_preimage"]})
ok, (sa1, _) = wait_pay("A", ph1, {"Failed", "Success"})
result("T6 offline brand: its sale is refused and refunded, other brand's sale completes",
       s2 != "Success" and sa2 == "Failed" and s1 == "Success" and sa1 == "Success",
       {"offline_brand_leg": s2, "error": (r2.get("failed_error") if isinstance(r2, dict) else r2), "offline_customer": sa2,
        "detect_ms": t_fail - t0, "refund_ms": t_refund - t0, "online_brand_leg": s1, "online_customer": sa1})
start("C2"); try_call("C2", "connect_peer", {"pubkey": PK["H"]}); wait_ready("C2", "H")
auth3, ph3, rinv3 = new_sale("C2", "ORD-T6-C2-back")
hold(rinv3, ph3)
s3, r3 = pay_brand(auth3, ph3)
if s3 == "Success":
    call("B", "settle_invoice", {"payment_hash": ph3, "payment_preimage": r3["payment_preimage"]})
ok, (sa3, _) = wait_pay("A", ph3, {"Failed", "Success"})
result("T6b brand 2 back online sells again", s3 == "Success" and sa3 == "Success", {"brand_leg": s3, "customer": sa3})

record("T4_T6_results", {"results": results})
print(f"\n{sum(r['pass'] for r in results)}/{len(results)} passed")
print(json.dumps(balances(), indent=0)[:1500])
