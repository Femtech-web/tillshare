"use client";

import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { api, type PublicSale } from "@/lib/api";
import { ckbNumber, ms, short } from "@/lib/format";

interface Live {
  title: string;
  image: string;
  brand: string;
  store: string;
  total: number;
  share: number;
  hash: string | null;
  brandMs: number | null;
  storeMs: number | null;
}

const FALLBACK: Live = { title: "Speckled stoneware cup", image: "/products/cup.jpg", brand: "Halden Ceramics", store: "Common Room", total: 12, share: 9, hash: null, brandMs: null, storeMs: null };

const STEPS = ["Customer pays once", "Held. The store can't collect yet", "The brand is paid first", "Only then the store collects"];

function useLatestSale() {
  const [d, setD] = useState<Live>(FALLBACK);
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
            image: full.product.image,
            brand: full.brand.name,
            store: full.store.name,
            total: ckbNumber(full.retail_amount),
            share: ckbNumber(full.brand_amount),
            hash: full.payment_hash,
            brandMs: held && paid ? paid - held : null,
            storeMs: paid && done ? done - paid : null,
          });
      } catch {}
    })();
    return () => {
      alive = false;
    };
  }, []);
  return d;
}

const fmt = (n: number) => n.toFixed(2);

export function TagSplit() {
  const d = useLatestSale();
  const reduce = useReducedMotion();
  const [step, setStep] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setStep((s) => (s + 1) % 4), step === 3 ? 3400 : 2000);
    return () => clearTimeout(t);
  }, [step]);

  const spring = reduce ? { duration: 0 } : { type: "spring" as const, stiffness: 140, damping: 18 };

  return (
    <div className="relative mx-auto w-full max-w-[520px]">
      <div className="relative overflow-hidden rounded-[22px] bg-forest-2 ring-1 ring-ivory/10">
        <div className="relative aspect-[4/3.3]">
          <Image src={d.image} alt={d.title} fill sizes="520px" className="object-cover opacity-90" priority />
          <div className="absolute inset-0 bg-gradient-to-t from-forest/85 via-forest/10 to-transparent" />
          <div className="absolute left-5 top-5 rounded-full bg-forest/70 px-3 py-1.5 text-[12px] text-ivory backdrop-blur">
            {d.title} · {d.brand}
          </div>

          <div className="absolute inset-x-5 bottom-5 flex flex-col gap-2.5" aria-live="polite">
            <AnimatePresence initial={false}>
              {step < 2 && (
                <motion.div key="whole" layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={spring}>
                  <Tag tone={step === 1 ? "held" : "ivory"} left={step === 1 ? "Held at " + d.store : "Customer pays"} right={`${fmt(d.total)} CKB`} lock={step === 1} />
                </motion.div>
              )}
              {step >= 2 && (
                <motion.div key="brand" layout initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={spring}>
                  <Tag tone="citron" left={`${d.brand} · paid first`} right={`${fmt(d.share)} CKB`} check />
                </motion.div>
              )}
              {step >= 2 && (
                <motion.div key="store" layout initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ ...spring, delay: reduce ? 0 : 0.25 }}>
                  <Tag
                    tone={step === 3 ? "ivory" : "held"}
                    left={step === 3 ? `${d.store} · collected after` : `${d.store} · waiting`}
                    right={`${fmt(d.total - d.share)} CKB`}
                    lock={step === 2}
                    check={step === 3}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-ivory/10 px-5 py-4">
          <div className="flex gap-1.5" role="tablist" aria-label="Settlement steps">
            {STEPS.map((label, i) => (
              <button
                key={label}
                role="tab"
                aria-selected={i === step}
                aria-label={label}
                onClick={() => setStep(i)}
                className={`h-1.5 rounded-full transition-all ${i === step ? "w-8 bg-citron" : "w-3 bg-ivory/25"}`}
              />
            ))}
          </div>
          <p className="text-right text-[13px] text-ivory/80">{STEPS[step]}</p>
        </div>
      </div>
      <p className="mt-4 text-center text-[12px] text-ivory/60">
        {d.hash ? (
          <>
            Replaying a real testnet sale: brand paid {d.brandMs !== null ? `${ms(d.brandMs)} after the hold` : "first"}, store collected{" "}
            {d.storeMs !== null ? `${ms(d.storeMs)} later` : "after"}.{" "}
            <Link href={`/proof/${d.hash}`} className="text-citron underline decoration-citron/40 underline-offset-4">
              Proof {short(d.hash, 6, 4)}
            </Link>
          </>
        ) : (
          "Example amounts. Live sales replace this once the testnet service responds."
        )}
      </p>
    </div>
  );
}

function Tag({ tone, left, right, lock, check }: { tone: "ivory" | "citron" | "held"; left: string; right: string; lock?: boolean; check?: boolean }) {
  const cls = tone === "citron" ? "bg-citron text-forest" : tone === "held" ? "bg-ivory-2 text-forest" : "bg-ivory text-forest";
  return (
    <div className={`tag flex items-center justify-between gap-4 py-3 pl-9 pr-5 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.5)] ${cls}`} style={{ ["--tag-hole" as string]: "#143628" }}>
      <span className="flex items-center gap-2 text-[14px] font-medium">
        {lock && <Lock />}
        {check && <Check />}
        {left}
      </span>
      <span className="font-display num text-[20px] font-semibold tracking-tight">{right}</span>
    </div>
  );
}

function Lock() {
  return (
    <svg width="13" height="13" viewBox="0 0 12 12" fill="none" aria-hidden>
      <rect x="2" y="5.5" width="8" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function Check() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <circle cx="7" cy="7" r="6.3" fill="currentColor" opacity="0.15" />
      <path d="M4 7.2l2 2 4-4.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
