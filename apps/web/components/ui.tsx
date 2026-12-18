"use client";

import { useState } from "react";
import type { Check } from "@/lib/api";
import { STATE_COPY, short } from "@/lib/format";

const TONES = {
  neutral: "bg-ivory-2 text-ink-2",
  pending: "bg-amber-2 text-amber",
  good: "bg-moss-2 text-moss",
  bad: "bg-brick-2 text-brick",
};

export function StatePill({ state }: { state: string }) {
  const s = STATE_COPY[state] ?? { label: state, tone: "neutral" as const };
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${TONES[s.tone]}`}>
      {s.tone === "pending" && <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse-dot" />}
      {s.label}
    </span>
  );
}

export function Hash({ value, head = 10, tail = 8, className = "" }: { value: string | null | undefined; head?: number; tail?: number; className?: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-muted">—</span>;
  return (
    <button
      type="button"
      title={`Copy ${value}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className={`font-mono text-[12px] text-ink-2 underline decoration-line underline-offset-4 hover:text-ink ${className}`}
    >
      {copied ? "copied" : short(value, head, tail)}
    </button>
  );
}

export function CheckRow({ c }: { c: Check }) {
  return (
    <li className="flex gap-3 py-2.5">
      <span
        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] ${c.pass ? "bg-moss text-ivory" : "bg-brick text-ivory"}`}
        aria-label={c.pass ? "passed" : "failed"}
      >
        {c.pass ? "✓" : "✕"}
      </span>
      <span>
        <span className="block text-[14px] text-ink">{c.label}</span>
        <span className="block text-[13px] leading-snug text-muted">{c.detail}</span>
      </span>
    </li>
  );
}

export function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="border-t border-line pt-4">
      <p className="eyebrow text-muted">{label}</p>
      <p className="display num mt-2 text-[28px] leading-none text-forest">{value}</p>
      {note && <p className="mt-2 text-[12px] text-muted">{note}</p>}
    </div>
  );
}

export function Tier({ kind }: { kind: "verifiable" | "node" | "log" | "chain" }) {
  const copy = {
    verifiable: ["Anyone can check", "bg-moss-2 text-moss"],
    node: ["Reported by a node", "bg-amber-2 text-amber"],
    log: ["Tillshare's own record", "bg-ivory-2 text-ink-2"],
    chain: ["On CKB testnet", "bg-citron-2 text-forest"],
  }[kind];
  return <span className={`inline-block rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${copy[1]}`}>{copy[0]}</span>;
}
