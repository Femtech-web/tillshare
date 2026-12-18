"""T10: retailer paid the brand, then unilaterally force-closes its hub channel with the customer's payment
still held; can it claim on-chain with the preimage, and does the customer's payment complete?
T11: cooperative close of the brand channel, proceeds land in the brand's own CKB address."""
import subprocess
from lib import *

def onchain(node):
    addr = open(os.path.join(HERE, "net", "nodes", str({"A": 1, "H": 2, "B": 3, "C": 4, "D": 5, "C2": 6}[node]), "ckb", "wallet")).read().strip()
    out = subprocess.run([os.path.join(HERE, "bin", "ckb-cli"), "--url", "http://127.0.0.1:8114", "wallet", "get-capacity", "--address", addr],
                         capture_output=True, text=True, env=dict(os.environ, HOME=os.path.join(HERE, "net", "deploy", "node-data"))).stdout
    return float(out.split("total:")[1].split("(")[0]) if "total:" in out else out

def chan(node, peer, closed=False):
    cs = call(node, "list_channels", {"pubkey": PK[peer], "include_closed": closed})["channels"]
    return sorted(cs, key=lambda c: i(c["created_at"]))

FINAL = 160 * 60 * 1000 + 4 * HOUR + SAFETY_MS + HOUR
auth = brand_authorization("C2", "ORD-T10", "SCARF", 1, 80, 100)
ph = auth["invoice"]["data"]["payment_hash"]
rinv = retailer_invoice(ph, 100, "ORD-T10", FINAL)
call("A", "send_payment", {"invoice": rinv["invoice_address"], "tlc_expiry_limit": h(24 * HOUR)})
wait_inv("B", ph, {"Received"})
inc = [x for x in tlcs("B", "H") if x["payment_hash"] == ph][0]
call("B", "send_payment", {"invoice": auth["invoice_address"], "tlc_expiry_limit": h(i(inc["expiry"]) - now_ms() - SAFETY_MS)})
ok, (s, r) = wait_pay("B", ph, {"Success", "Failed"})
print("brand leg", s, "| brand invoice", inv_status("C2", ph), "| retailer invoice", inv_status("B", ph), "| customer", pay_status("A", ph)[0])

bh = [c for c in chan("B", "H") if c["state"]["state_name"] == "ChannelReady"][0]
pre = {"B_onchain": onchain("B"), "B_local": i(bh["local_balance"]) / CKB, "B_received_tlc": i(bh["received_tlc_balance"]) / CKB}
print("before force close:", pre)
t0 = now_ms()
print("force close:", try_call("B", "shutdown_channel", {"channel_id": bh["channel_id"], "force": True}))
states, a_status, inv = [], None, None
end = time.time() + 240
while time.time() < end:
    c = chan("B", "H", closed=True)
    st = [x for x in c if x["channel_id"] == bh["channel_id"]][0]
    a_status = pay_status("A", ph)[0]; inv = inv_status("B", ph)
    states.append((round((now_ms() - t0) / 1000, 1), st["state"]["state_name"], st["state"].get("state_flags"), a_status, inv))
    if a_status == "Success" and st["state"]["state_name"] == "Closed":
        break
    time.sleep(3)
for x in states[::3] + states[-1:]:
    print(x)
time.sleep(10)
post = {"B_onchain": onchain("B"), "customer": pay_status("A", ph)[0], "retailer_invoice": inv_status("B", ph),
        "elapsed_s": round((now_ms() - t0) / 1000, 1), "final_state": states[-1]}
closed = [x for x in chan("B", "H", closed=True) if x["channel_id"] == bh["channel_id"]][0]
post["commitment_tx"] = closed.get("latest_commitment_transaction_hash"); post["shutdown_tx"] = closed.get("shutdown_transaction_hash")
post["B_onchain_gain"] = round(post["B_onchain"] - pre["B_onchain"], 8) if isinstance(post["B_onchain"], float) else None
print("after:", post)
record("T10_force_close", {"hash": ph, "preimage": r.get("payment_preimage") if r else None, "pre": pre, "post": post, "timeline": states})

# T11: cooperative close of the brand channel; brand's proceeds settle to its own CKB lock.
ch = [c for c in chan("C", "H") if c["state"]["state_name"] == "ChannelReady"][0]
c_pre = {"C_onchain": onchain("C"), "C_channel_local": i(ch["local_balance"]) / CKB}
print("brand before close:", c_pre)
print(try_call("C", "shutdown_channel", {"channel_id": ch["channel_id"], "fee_rate": h(1000)}))
okc, _ = wait_until(lambda: ([x for x in chan("C", "H", closed=True) if x["channel_id"] == ch["channel_id"]][0]["state"]["state_name"] == "Closed", None), timeout=120, interval=2)
time.sleep(8)
cl = [x for x in chan("C", "H", closed=True) if x["channel_id"] == ch["channel_id"]][0]
c_post = {"C_onchain": onchain("C"), "shutdown_tx": cl.get("shutdown_transaction_hash"), "closed": okc}
c_post["C_onchain_gain"] = round(c_post["C_onchain"] - c_pre["C_onchain"], 8) if isinstance(c_post["C_onchain"], float) else None
tx = ckb_rpc("get_transaction", [c_post["shutdown_tx"]]) if c_post["shutdown_tx"] else None
if tx:
    c_post["shutdown_tx_status"] = tx["tx_status"]["status"]
    c_post["outputs_ckb"] = [i(o["capacity"]) / CKB for o in tx["transaction"]["outputs"]]
print("brand after close:", c_post)
record("T11_coop_close", {"pre": c_pre, "post": c_post})
