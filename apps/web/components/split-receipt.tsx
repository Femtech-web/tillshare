"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type PublicSale } from "@/lib/api";
import { ckbNumber, ms, short } from "@/lib/format";

interface ReceiptData {
  title: string;
  brand: string;
  store: string;
  total: number;
  brandShare: number;
  hash: string | null;
  order: string;
  brandAfter: number | null;
  storeAfter: number | null;
  live: boolean;
}

const FALLBACK: ReceiptData = {
  title: "Speckled stoneware cup",
  brand: "Halden Ceramics",
  store: "Common Room",
  total: 12,
  brandShare: 9,
  hash: null,
  order: "TS-DEMO",
  brandAfter: null,
  storeAfter: null,
  live: false,
};

function useLatest(): ReceiptData {
  const [d, setD] = useState<ReceiptData>(FALLBACK);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = await api<PublicSale[]>("/api/sales?limit=20");
        const s = list.find((x) => x.state === "settled");
        if (!s) return;
        const full = await api<PublicSale>(`/api/checkouts/${s.id}`);
        const at = (t: string) => full.timeline?.find((e) => e.type === t)?.at ?? null;
        const held = at("held");
        const paid = at("brand_paid");
        const done = at("settled");
        if (alive)
          setD({
            title: full.product.title,
            brand: full.brand.name,
            store: full.store.name,
            total: ckbNumber(full.retail_amount),
            brandShare: ckbNumber(full.brand_amount),
            hash: full.payment_hash,
            order: full.order,
            brandAfter: held && paid ? paid - held : null,
            storeAfter: paid && done ? done - paid : null,
            live: true,
          });
      } catch {}
    })();
    return () => {
      alive = false;
    };
  }, []);
  return d;
}

const money = (n: number) => n.toFixed(2);

export function SplitReceipt() {
  const d = useLatest();
  const [step, setStep] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setStep((s) => (s + 1) % 5), step === 4 ? 3600 : step === 0 ? 900 : 1300);
    return () => clearTimeout(t);
  }, [step]);

  const line = (show: boolean, children: React.ReactNode, key: string) => (
    <AnimatePresence>
      {show && (
        <motion.div key={key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <div className="relative mx-auto w-full max-w-[380px] -rotate-[1.5deg] drop-shadow-[0_30px_40px_rgba(0,0,0,0.45)]">
      <div className="receipt relative bg-[#fbf8f1] px-7 pb-8 pt-9 font-mono text-[12.5px] text-ink">
        <p className="text-center text-[13px] tracking-[0.2em]">{d.store.toUpperCase()}</p>
        <p className="mt-1 text-center text-[10px] tracking-[0.18em] text-muted">CONSIGNMENT · {d.live ? "CKB TESTNET" : "EXAMPLE"}</p>
        <div className="my-5 border-t border-dashed border-ink/25" />
        <div className="flex justify-between">
          <span>{d.title}</span>
          <span>{money(d.total)}</span>
        </div>
        <div className="mt-1 text-[10px] text-muted">by {d.brand}</div>
        <div className="my-5 border-t border-dashed border-ink/25" />
        <div className="min-h-[132px] space-y-3">
          {line(
            step >= 1,
            <div className="flex justify-between">
              <span>Customer pays</span>
              <span>
                {money(d.total)} <span className="text-muted">held</span>
              </span>
            </div>,
            "pay",
          )}
          {line(
            step >= 2,
            <div className="relative flex justify-between text-moss">
              <span>{d.brand}</span>
              <span>{money(d.brandShare)}</span>
            </div>,
            "brand",
          )}
          {line(
            step >= 3,
            <div className="flex justify-between">
              <span>{d.store}</span>
              <span>
                {money(d.total - d.brandShare)} <span className="text-muted">after</span>
              </span>
            </div>,
            "store",
          )}
        </div>
        <div className="my-5 border-t border-dashed border-ink/25" />
        <div className="flex justify-between text-[10px] text-muted">
          <span>{d.order}</span>
          <span>{d.hash ? short(d.hash, 6, 4) : "—"}</span>
        </div>
        {d.live && d.brandAfter !== null && d.storeAfter !== null && (
          <p className="mt-2 text-[10px] text-muted">
            brand paid +{ms(d.brandAfter)} · store collected +{ms(d.storeAfter)}
          </p>
        )}

        <AnimatePresence>
          {step >= 2 && (
            <motion.div
              key="stamp"
              initial={{ scale: 1.9, opacity: 0, rotate: -24 }}
              animate={{ scale: 1, opacity: 1, rotate: -14 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 18 }}
              className="pointer-events-none absolute bottom-[64px] left-[46%] grid h-[92px] w-[92px] place-items-center rounded-full border-[2.5px] border-moss text-center text-moss"
            >
              <span className="text-[11px] font-semibold leading-tight tracking-[0.16em]">
                PAID
                <br />
                FIRST
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {d.live && d.hash && (
        <Link href={`/proof/${d.hash}`} className="mt-5 block text-center text-[12px] text-paper/80 underline decoration-paper/30 underline-offset-4 hover:text-paper">
          This is a real testnet sale. Inspect its proof →
        </Link>
      )}
    </div>
  );
}
