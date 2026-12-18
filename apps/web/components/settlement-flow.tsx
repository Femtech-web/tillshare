"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";

type Path = "success" | "failure";

const STEPS: Record<Path, { title: string; body: string }[]> = {
  success: [
    { title: "The customer pays 12 CKB", body: "The payment reaches the store's node but stays locked. The store cannot collect it yet." },
    { title: "The store pays the brand first", body: "Using the same payment lock, the store sends the brand its 9 CKB share from its own channel." },
    { title: "The brand's node releases the key", body: "The brand's node only reveals the secret after receiving its full share." },
    { title: "Only now can the store collect", body: "The same secret unlocks the customer's 12 CKB. The store keeps its 3 CKB margin." },
  ],
  failure: [
    { title: "The customer pays 12 CKB", body: "The payment reaches the store's node, locked." },
    { title: "The brand can't be paid", body: "The brand is offline, out of receiving capacity, or withdrew the item. No key is released." },
    { title: "The store releases the hold", body: "Without the key the store can't collect, so the customer's payment returns automatically." },
  ],
};

const X = { customer: "8%", store: "50%", brand: "92%" };

export function SettlementFlow({ compact = false }: { compact?: boolean }) {
  const [path, setPath] = useState<Path>("success");
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const steps = STEPS[path];

  useEffect(() => {
    if (paused) return;
    const t = setTimeout(() => setStep((s) => (s + 1) % (steps.length + 1)), step === steps.length ? 1400 : 2800);
    return () => clearTimeout(t);
  }, [step, paused, steps.length]);

  const shown = Math.min(step, steps.length - 1);
  const storeUnlocked = path === "success" && step >= 3;
  const brandPaid = path === "success" && step >= 1;
  const keyMoving = path === "success" && step === 2;
  const refund = path === "failure" && step >= 2;

  return (
    <div onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} className="rounded-[10px] border hairline bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b hairline px-5 py-3 md:px-7">
        <p className="eyebrow">How a protected sale settles</p>
        <div className="flex rounded-full border hairline p-0.5 text-[12px]">
          {(["success", "failure"] as Path[]).map((p) => (
            <button
              key={p}
              onClick={() => {
                setPath(p);
                setStep(0);
              }}
              className={`rounded-full px-3 py-1 transition ${path === p ? "bg-ink text-paper" : "text-ink-2 hover:text-ink"}`}
            >
              {p === "success" ? "Brand gets paid" : "Brand can't be paid"}
            </button>
          ))}
        </div>
      </div>

      <div className={`relative px-5 md:px-7 ${compact ? "py-10" : "py-14"}`}>
        <div className="relative h-[190px]">
          <div className="absolute left-[8%] right-[8%] top-[58px] h-px bg-line" />
          <div className="absolute left-[50%] right-[8%] top-[168px] h-px border-t border-dashed border-line" />
          {(["customer", "store", "brand"] as const).map((k) => (
            <div key={k} className="absolute top-0 -translate-x-1/2 text-center" style={{ left: X[k] }}>
              <div
                className={`mx-auto grid h-[116px] w-[116px] place-items-center rounded-full border transition-colors duration-500 md:h-[128px] md:w-[128px] ${
                  k === "brand" && brandPaid ? "border-moss bg-moss-2" : k === "store" && storeUnlocked ? "border-clay bg-clay-2/60" : "hairline bg-paper"
                }`}
              >
                <div>
                  <p className="display text-[22px] md:text-[26px]">{k === "customer" ? "Customer" : k === "store" ? "Store" : "Brand"}</p>
                  <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                    {k === "store"
                      ? storeUnlocked
                        ? "+3 CKB margin"
                        : step >= 1 && !refund
                          ? "locked"
                          : refund
                            ? "released"
                            : "Common Room"
                      : k === "brand"
                        ? brandPaid
                          ? "+9 CKB, first"
                          : path === "failure" && step >= 1
                            ? "unreachable"
                            : "Halden"
                        : refund
                          ? "refunded"
                          : "−12 CKB"}
                  </p>
                </div>
              </div>
            </div>
          ))}

          <AnimatePresence>
            {step >= 0 && step < steps.length + 1 && (
              <motion.div
                key={`pay-${path}`}
                initial={{ left: X.customer, opacity: 0 }}
                animate={{
                  left: refund ? X.customer : step >= 0 ? X.store : X.customer,
                  opacity: path === "success" && step >= 3 ? 0 : 1,
                }}
                transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                className="absolute top-[44px] -translate-x-1/2"
              >
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[12px] shadow-sm ${refund ? "bg-paper-2 text-ink-2" : "bg-ink text-paper"}`}>
                  {!refund && step >= 0 && step < 3 && <LockIcon />}12 CKB
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          {path === "success" && step >= 1 && (
            <motion.div
              key="share"
              initial={{ left: X.store, opacity: 0 }}
              animate={{ left: X.brand, opacity: step >= 2 ? 0.0 : 1 }}
              transition={{ duration: 1, ease: [0.22, 1, 0.36, 1] }}
              className="absolute top-[154px] -translate-x-1/2"
            >
              <span className="rounded-full bg-moss px-3 py-1.5 font-mono text-[12px] text-paper shadow-sm">9 CKB</span>
            </motion.div>
          )}

          {keyMoving && (
            <motion.div
              initial={{ left: X.brand, opacity: 0 }}
              animate={{ left: X.store, opacity: 1 }}
              transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
              className="absolute top-[154px] -translate-x-1/2"
            >
              <span className="inline-flex items-center gap-1.5 rounded-full border border-clay bg-paper px-3 py-1.5 font-mono text-[12px] text-clay shadow-sm">
                <KeyIcon /> secret
              </span>
            </motion.div>
          )}
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-[1fr_1.2fr] md:items-end">
          <AnimatePresence mode="wait">
            <motion.div key={`${path}-${shown}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35 }}>
              <p className="font-mono text-[11px] text-clay">
                {String(shown + 1).padStart(2, "0")} / {String(steps.length).padStart(2, "0")}
              </p>
              <p className="display mt-2 text-[30px] md:text-[34px]">{steps[shown]!.title}</p>
              <p className="mt-2 max-w-md text-[15px] leading-relaxed text-ink-2">{steps[shown]!.body}</p>
            </motion.div>
          </AnimatePresence>
          <div className="flex gap-1.5 md:justify-end">
            {steps.map((_, i) => (
              <button
                key={i}
                aria-label={`Step ${i + 1}`}
                onClick={() => {
                  setStep(i);
                  setPaused(true);
                }}
                className={`h-1 w-10 rounded-full transition-colors ${i <= shown ? "bg-ink" : "bg-line"}`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
      <rect x="2" y="5.5" width="8" height="5.5" rx="1" stroke="currentColor" />
      <path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" />
    </svg>
  );
}

function KeyIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
      <circle cx="4" cy="6" r="2.5" stroke="currentColor" />
      <path d="M6.5 6H11M9.5 6v2" stroke="currentColor" />
    </svg>
  );
}
