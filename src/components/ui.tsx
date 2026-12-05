"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Tone } from "@/lib/engine/compute";
import type { AlertRule, AlertState, FeedStatus, Side } from "@/lib/types";

export const cn = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

/** Colour carries meaning only: green = discount, amber = premium, grey = inside band. */
export const TONE_TEXT: Record<Tone, string> = { buy: "text-buy", prem: "text-prem", flat: "text-flat" };
export const TONE_HEX: Record<Tone, string> = { buy: "#3ddc84", prem: "#f5a623", flat: "#6b7480" };

/** Briefly highlights its content when `v` changes. Neutral colour, no layout shift. */
export function Flash({ v, className, children }: { v: unknown; className?: string; children: ReactNode }) {
  const prev = useRef(v);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (prev.current !== v) {
      prev.current = v;
      setN((x) => x + 1);
    }
  }, [v]);
  return (
    <span key={n} className={cn("inline-block rounded-sm px-1 -mx-1", n > 0 && "flash", className)}>
      {children}
    </span>
  );
}

const BADGE = "inline-block rounded-sm px-1.5 py-px text-[10px] font-semibold tracking-wider leading-4 whitespace-nowrap";

export function FeedBadge({ status }: { status: FeedStatus }) {
  if (status === "ok") return <span className={cn(BADGE, "text-mute border border-line")}>OK</span>;
  if (status === "retrying") return <span className={cn(BADGE, "text-bad border border-bad")}>RETRY</span>;
  return <span className={cn(BADGE, "bg-bad text-black")}>{status === "stale" ? "STALE" : "BLIND"}</span>;
}

export function PhaseBadge({ state, rule, side }: { state?: AlertState; rule: AlertRule; side: Side }) {
  const tone = side === "buy" ? "buy" : "prem";
  if (!state || state.phase === "armed") {
    const confirming = state && state.confirmCount > 0;
    return (
      <span className={cn(BADGE, "border border-line", confirming ? "text-ink" : "text-mute")}>
        {confirming ? `CONFIRM ${state.confirmCount}/${rule.confirmReads}` : "ARMED"}
      </span>
    );
  }
  if (state.phase === "fired")
    return <span className={cn(BADGE, tone === "buy" ? "bg-buy text-black" : "bg-prem text-black")}>FIRED</span>;
  return (
    <span className={cn(BADGE, "border", tone === "buy" ? "border-buy text-buy" : "border-prem text-prem")}>
      RE-ARMING
    </span>
  );
}

export function MockBadge() {
  return <span className={cn(BADGE, "border border-dashed border-mute text-mute")}>MOCK</span>;
}

export function Panel({
  title,
  right,
  children,
  className,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border border-line bg-panel", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-widest text-mute">{title}</h2>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { v: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex border border-line">
      {options.map((o) => (
        <button
          key={String(o.v)}
          onClick={() => onChange(o.v)}
          className={cn(
            "px-2 py-1 text-[11px] border-r border-line last:border-r-0",
            o.v === value ? "bg-ink text-black font-semibold" : "text-mute hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
