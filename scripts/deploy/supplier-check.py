"""Live check of supplier payments on the deployed service, using only public pilot endpoints.

Creates a pilot brand with one product, sells it, then sends two supplier payments at once that together exceed the
brand's proceeds (exactly one may go through), repeats the paid invoice (it must not be paid or restocked again),
and checks the balance and stock afterwards. Test CKB only.

  python3 scripts/deploy/supplier-check.py [--api https://tillshare-api.fly.dev]
"""
import argparse
import json
import os
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--api", default="https://tillshare-api.fly.dev")
API = ap.parse_args().api.rstrip("/")
CKB = 100_000_000
CAFILE = os.environ.get("SSL_CERT_FILE") or ("/etc/ssl/cert.pem" if os.path.exists("/etc/ssl/cert.pem") else None)
results = []


def call(method, path, body=None, headers=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"content-type": "application/json", "user-agent": "tillshare-supplier-check", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=60, context=ssl.create_default_context(cafile=CAFILE)) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def check(name, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"\n      {detail}" if detail else ""))


s, b = call("POST", "/api/pilot/brands", {"name": "Release check", "craft": "Automated supplier test"})
brand, token = b["brand"]["id"], b["token"]
mine = {"x-tillshare-session": token}
s, p = call("POST", f"/api/pilot/brands/{brand}/products", {"title": "Check mug", "detail": "Test item", "image": "/products/cup.jpg", "price": 14, "share": 10, "stock": 2}, mine)
check("new product reports its consigned units", s == 200 and p.get("available") == 2, f"available={p.get('available')}")
sku = p["sku"]

s, r = call("POST", "/api/session", {"role": "retailer"})
s, sale = call("POST", "/api/checkouts", {"sku": sku, "qty": 1}, {"x-tillshare-session": r["token"], "x-pilot-sessions": token})
s, _ = call("POST", f"/api/checkouts/{sale['id']}/pay", None, {"x-checkout-token": sale["access_token"]})
for _ in range(40):
    s, st = call("GET", f"/api/checkouts/{sale['id']}")
    if st.get("terminal"):
        break
    time.sleep(1)
check("the sale settles", st.get("state") == "settled", f"order {st.get('order')}: {st.get('state')}")


def overview():
    return call("GET", f"/api/brands/{brand}/overview", None, mine)[1]


start = overview()
spendable = int(start["earnings"]["spendable"])
check("the brand's proceeds are 10 CKB", spendable == 10 * CKB, f"spendable {spendable / CKB} CKB")

invoices = [call("POST", f"/api/brands/{brand}/upstream-invoice", {"amount": 6, "note": f"Release check {k}"}, mine)[1] for k in "AB"]
check("each supplier invoice states its fee cap", all(i.get("fee_cap") for i in invoices), f"fee cap {int(invoices[0]['fee_cap']) / CKB} CKB")
answers = [None, None]


def pay(k):
    answers[k] = call("POST", f"/api/brands/{brand}/pay-upstream", {"invoice": invoices[k]["invoice"], "note": invoices[k]["note"], "restock": {"sku": sku, "units": 1}}, mine)


threads = [threading.Thread(target=pay, args=(k,)) for k in (0, 1)]
[t.start() for t in threads]
[t.join() for t in threads]
paid = [a for a in answers if a[0] == 200 and a[1].get("status") == "Success"]
refused = [a for a in answers if a[0] == 400]
check("two payments of 6 CKB at once from 10 CKB: one is paid, one refused", len(paid) == 1 and len(refused) == 1,
      f"answers: {[(a[0], a[1].get('status') or a[1].get('error')) for a in answers]}")
won = 0 if answers[0] in paid else 1
check("the paid one restocked 1 unit", bool(paid) and paid[0][1].get("restocked") == {"sku": sku, "units": 1})

s, again = call("POST", f"/api/brands/{brand}/pay-upstream", {"invoice": invoices[won]["invoice"], "note": invoices[won]["note"], "restock": {"sku": sku, "units": 1}}, mine)
check("repeating the paid invoice doesn't pay or restock again", s == 200 and again.get("repeated") is True, f"status {again.get('status')}, repeated {again.get('repeated')}")

end = overview()
fee = int(paid[0][1]["fee"]) if paid else 0
product = next(x for x in end["products"] if x["sku"] == sku)
check("balance is proceeds minus one invoice and its actual fee", int(end["earnings"]["spendable"]) == spendable - 6 * CKB - fee,
      f"spendable {int(end['earnings']['spendable']) / CKB} CKB, fee {fee / CKB} CKB")
check("stock: 2 consigned, 1 sold, 1 restocked once", product["available"] == 2, f"available {product['available']}")

print(f"\n{sum(results)} passed, {len(results) - sum(results)} failed")
sys.exit(0 if all(results) else 1)
