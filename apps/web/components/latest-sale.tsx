"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type PublicSale } from "@/lib/api";
import { ago, ckb, ms, short } from "@/lib/format";

export function LatestSale() {
  const [sale, setSale] = useState<PublicSale | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = await api<PublicSale[]>("/api/sales?limit=20");
        const s = list.find((x) => x.state === "settled");
        if (!s) return alive && setMissing(true);
        const full = await api<PublicSale>(`/api/checkouts/${s.id}`);
        if (alive) {
          setSale(full);
          setMissing(false);
        }
      } catch {
        if (alive) setMissing(true);
      }
    };
    load();
    const t = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const at = (type: string) => sale?.timeline?.find((e) => e.type === type)?.at;
  const held = at("held");
  const brandPaid = at("brand_paid");
  const settled = at("settled");

  if (missing && !sale)
    return (
      <div className="rounded-[10px] border hairline bg-card p-6 text-[14px] text-ink-2">
        No protected sale has settled on this network yet.{" "}
        <Link href="/shop" className="text-clay underline underline-offset-4">
          Make the first one
        </Link>
        .
      </div>
    );
  if (!sale) return <div className="h-[260px] animate-pulse rounded-[10px] bg-paper-2" />;

  return (
    <Link href={`/proof/${sale.payment_hash}`} className="group block rounded-[10px] border hairline bg-card p-6 transition hover:border-ink/30">
      <div className="flex items-center justify-between">
        <p className="eyebrow">Latest protected sale</p>
        <span className="font-mono text-[11px] text-muted">{ago(settled ?? sale.created_at)}</span>
      </div>
      <div className="mt-5 flex items-center gap-4">
        <Image src={sale.product.image} alt="" width={72} height={72} className="h-16 w-16 rounded-md object-cover" />
        <div>
          <p className="text-[16px]">{sale.product.title}</p>
          <p className="text-[13px] text-muted">
            {sale.brand.name} at {sale.store.name}
          </p>
        </div>
      </div>
      <ol className="mt-6 space-y-3 text-[14px]">
        <li className="flex justify-between">
          <span className="text-ink-2">Customer payment held</span>
          <span className="font-mono text-[12px]">{ckb(sale.retail_amount)}</span>
        </li>
        <li className="flex justify-between">
          <span>
            <span className="text-moss">●</span> {sale.brand.name} paid first
          </span>
          <span className="font-mono text-[12px] text-moss">
            {ckb(sale.brand_amount)} · {held && brandPaid ? `+${ms(brandPaid - held)}` : ""}
          </span>
        </li>
        <li className="flex justify-between">
          <span className="text-ink-2">Then the store collected</span>
          <span className="font-mono text-[12px]">
            {ckb(BigInt(sale.retail_amount) - BigInt(sale.brand_amount))} · {brandPaid && settled ? `+${ms(settled - brandPaid)}` : ""}
          </span>
        </li>
      </ol>
      <p className="mt-6 flex items-center justify-between border-t hairline pt-4 text-[12px]">
        <span className="font-mono text-muted">{short(sale.payment_hash)}</span>
        <span className="text-clay group-hover:underline">Inspect the proof →</span>
      </p>
    </Link>
  );
}
