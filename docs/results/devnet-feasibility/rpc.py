import json, sys, time, urllib.request
PORTS = {"A": 21714, "H": 21715, "B": 21716, "C": 21717, "D": 21718, "C2": 21719}
NAMES = {"A": "customer", "H": "hub/LSP", "B": "retailer", "C": "brand", "D": "upstream supplier", "C2": "brand 2"}
_id = [0]
def call(node, method, params=None, timeout=60):
    _id[0] += 1
    body = json.dumps({"jsonrpc": "2.0", "id": _id[0], "method": method, "params": [params] if params is not None else []}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{PORTS[node]}", body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        out = json.loads(r.read())
    if "error" in out:
        raise RuntimeError(f"{node}.{method}: {out['error']}")
    return out["result"]
def try_call(node, method, params=None, timeout=60):
    try:
        return True, call(node, method, params, timeout)
    except Exception as e:
        return False, str(e)
def h(x): return hex(x)
def i(x): return int(x, 16) if isinstance(x, str) else x
CKB = 100_000_000
def ckb_rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request("http://127.0.0.1:8114", body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read()).get("result")
def mine(n=1):
    for _ in range(n): ckb_rpc("generate_block", [])
