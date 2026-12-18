"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Check } from "@/lib/api";
import { STATE_COPY, short } from "@/lib/format";

const TONES = {
  neutral: "bg-ivory-2 text-ink-2",
  pending: "bg-amber-2 text-amber",
  good: "bg-moss-2 text-moss",
  bad: "bg-brick-2 text-brick",
};

const ICON = { neutral: "○", pending: "", good: "✓", bad: "!" };

// The label always carries the meaning; color and icon only reinforce it.
export function StatePill({ state }: { state: string }) {
  const s = STATE_COPY[state] ?? { label: state, tone: "neutral" as const };
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${TONES[s.tone]}`}>
      {s.tone === "pending" ? <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current animate-pulse-dot" /> : <span aria-hidden>{ICON[s.tone]}</span>}
      {s.label}
    </span>
  );
}

const BUTTON = {
  primary: "bg-forest text-ivory hover:bg-forest-3",
  accent: "bg-citron text-forest hover:brightness-95",
  secondary: "text-forest ring-1 ring-line hover:ring-forest bg-transparent",
  inverse: "text-ivory ring-1 ring-ivory/30 hover:ring-ivory",
  link: "text-forest underline decoration-forest/30 underline-offset-4 hover:decoration-forest",
};
const SIZE = { sm: "px-3.5 py-2 text-[13px]", md: "px-5 py-2.5 text-[14px]", lg: "px-6 py-3.5 text-[15px]" };

type ButtonProps = {
  variant?: keyof typeof BUTTON;
  size?: keyof typeof SIZE;
  href?: string;
  external?: boolean;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">;

export function Button({ variant = "primary", size = "md", href, external, className = "", children, ...rest }: ButtonProps) {
  const cls =
    variant === "link"
      ? `${BUTTON.link} ${className}`
      : `inline-flex items-center justify-center gap-2 rounded-full font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${BUTTON[variant]} ${SIZE[size]} ${className}`;
  if (href)
    return external ? (
      <a href={href} target="_blank" rel="noreferrer" className={cls}>
        {children}
      </a>
    ) : (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  return (
    <button type="button" className={cls} {...rest}>
      {children}
    </button>
  );
}

export function Notice({ tone = "info", children, className = "" }: { tone?: "info" | "success" | "warn" | "error"; children: React.ReactNode; className?: string }) {
  const cls = { info: "bg-citron-2 text-forest", success: "bg-moss-2 text-moss", warn: "bg-amber-2 text-amber", error: "bg-brick-2 text-brick" }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg px-4 py-3 text-[14px] leading-snug ${cls} ${className}`}>
      {children}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brick-2 px-5 py-4 text-[14px] text-brick">
      <span>{message}</span>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-md bg-ivory-2 ${className}`} />;
}

export function Disclosure({ summary, children, defaultOpen, className = "" }: { summary: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean; className?: string }) {
  return (
    <details open={defaultOpen} className={`group ${className}`}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[14px] text-forest [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="inline-block transition group-open:rotate-90">›</span>
        {summary}
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className="m-0 ml-auto h-full max-h-none w-full max-w-[520px] bg-ivory p-0 text-ink backdrop:bg-forest/40 sm:h-full"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-[16px] font-medium text-forest">{title}</h2>
          <button onClick={onClose} className="rounded-full px-3 py-1.5 text-[13px] text-ink-2 ring-1 ring-line hover:ring-forest">
            Close
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </dialog>
  );
}

export function Hash({ value, head = 10, tail = 8, className = "" }: { value: string | null | undefined; head?: number; tail?: number; className?: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-ink-2">—</span>;
  return (
    <button
      type="button"
      title={`Copy ${value}`}
      aria-label={`Copy ${value}`}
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
      <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] text-ivory ${c.pass ? "bg-moss" : "bg-brick"}`} aria-hidden>
        {c.pass ? "✓" : "✕"}
      </span>
      <span>
        <span className="block text-[14px] text-ink">
          {c.label}
          <span className="sr-only">{c.pass ? " (passed)" : " (failed)"}</span>
        </span>
        <span className="block text-[13px] leading-snug text-ink-2">{c.detail}</span>
      </span>
    </li>
  );
}

export function Tier({ kind }: { kind: "verifiable" | "browser" | "node" | "log" | "chain" }) {
  const copy = {
    browser: ["Checked in your browser", "bg-moss-2 text-moss"],
    verifiable: ["Anyone can check", "bg-moss-2 text-moss"],
    node: ["From our payment records", "bg-amber-2 text-amber"],
    log: ["Tillshare's own record", "bg-ivory-2 text-ink-2"],
    chain: ["On CKB testnet", "bg-citron-2 text-forest"],
  }[kind];
  return <span className={`inline-block rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${copy[1]}`}>{copy[0]}</span>;
}

export function Stat({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="border-t border-line pt-4">
      <p className="text-[13px] text-ink-2">{label}</p>
      <p className="display num mt-2 text-[30px] leading-none text-forest">{value}</p>
      {note && <p className="mt-2 text-[12px] leading-snug text-ink-2">{note}</p>}
    </div>
  );
}
