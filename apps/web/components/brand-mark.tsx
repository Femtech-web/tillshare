export function TagMark({ className = "h-5 w-7", tone = "forest" }: { className?: string; tone?: "forest" | "citron" | "ivory" }) {
  const fill = tone === "citron" ? "#d6f35b" : tone === "ivory" ? "#f5f0e6" : "#0d2a1f";
  const hole = tone === "forest" ? "#d6f35b" : "#0d2a1f";
  return (
    <svg viewBox="0 0 28 20" className={className} aria-hidden>
      <path d="M7 1h18a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7L1 10z" fill={fill} />
      <circle cx="8" cy="10" r="2" fill={hole} />
      <path d="M15 6v8M19 6v8" stroke={hole} strokeWidth="1.6" strokeLinecap="round" opacity="0.9" />
    </svg>
  );
}

export function Wordmark({ tone = "forest" }: { tone?: "forest" | "ivory" }) {
  return (
    <span className={`flex items-center gap-2 ${tone === "ivory" ? "text-ivory" : "text-forest"}`}>
      <TagMark tone={tone === "ivory" ? "citron" : "forest"} />
      <span className="font-display text-[19px] font-semibold tracking-[-0.03em]">Tillshare</span>
    </span>
  );
}
