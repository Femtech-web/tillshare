// Reads Fiber invoice strings (one per line on stdin) and prints, for each, what its signature proves.
// An unsigned invoice is reported as unsigned: fiber-types' check_signature() accepts those, so it is not enough alone.
use fiber_types::CkbInvoice;
use serde_json::json;
use std::io::BufRead;
use std::str::FromStr;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let s = line.expect("stdin").trim().to_string();
        if s.is_empty() {
            continue;
        }
        let out = match CkbInvoice::from_str(&s) {
            Err(e) => json!({ "invoice": s, "decoded": false, "error": format!("{e:?}") }),
            Ok(inv) => {
                let recovered = inv.recover_payee_pub_key().ok().map(|k| hex(&k.serialize()));
                let payee = inv.payee_pub_key().map(|k| hex(&k.serialize()));
                let signature_valid = inv.is_signed() && inv.check_signature().is_ok();
                json!({
                    "invoice": s,
                    "decoded": true,
                    "signed": inv.is_signed(),
                    "signature_valid": signature_valid,
                    "signer": recovered,
                    "payee_attribute": payee,
                    "signer_is_payee": signature_valid && payee.is_some() && recovered == payee,
                    "currency": format!("{:?}", inv.currency),
                    "payment_hash": serde_json::to_value(inv.payment_hash()).ok(),
                    "amount": inv.amount().map(|a| a.to_string()),
                    "description": inv.description(),
                    "timestamp_ms": inv.data.timestamp.to_string(),
                    "expiry_s": inv.expiry_time().map(|d| d.as_secs()),
                })
            }
        };
        println!("{out}");
    }
}

fn hex(b: &[u8]) -> String {
    let mut s = String::from("0x");
    for x in b {
        s.push_str(&format!("{x:02x}"));
    }
    s
}
