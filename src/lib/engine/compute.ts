import type { AlertRule, LadderPoint, MarketSnapshot, Side, SourceRef } from "../types";

/** Sizes quoted on every poll. Presets and custom sizes are read off this ladder. */
export const LADDER = [1_000, 5_000, 10_000, 50_000, 100_000, 250_000, 1_000_000];

export const feedKey = (r: SourceRef) => `${r.source}:${r.chain}`;

/**
 * Size-adjusted gap. For a discount you buy, so a fill above the mid eats the gap.
 * For a premium you sell, so a fill below the mid eats the gap.
 * Positive result = profit left before redemption and hedge costs.
 */
export function edgePct(side: Side, effectivePrice: number, reference: number): number {
  const g = ((effectivePrice - reference) / reference) * 100;
  return side === "buy" ? -g : g;
}

/**
 * Largest size where the average fill still beats fair value (linear between ladder points).
 * Looks for the last profitable size, because fixed gas can make small sizes unprofitable
 * while mid sizes still work.
 */
export function maxSizeFromLadder(ladder: LadderPoint[]): { size: number; capped: boolean } {
  let i = ladder.length - 1;
  while (i >= 0 && ladder[i].edgePct <= 0) i--;
  if (i < 0) return { size: 0, capped: false };
  if (i === ladder.length - 1) return { size: ladder[i].sizeUsd, capped: true };
  const a = ladder[i];
  const b = ladder[i + 1];
  const t = a.edgePct / (a.edgePct - b.edgePct);
  return { size: a.sizeUsd + t * (b.sizeUsd - a.sizeUsd), capped: false };
}

/** Read a ladder value at any size by linear interpolation (extrapolates at the ends). */
export function interp(ladder: LadderPoint[], sizeUsd: number, key: "edgePct" | "effectivePrice"): number {
  if (!ladder.length) return 0;
  if (ladder.length === 1) return ladder[0][key];
  let i = ladder.findIndex((p) => p.sizeUsd >= sizeUsd);
  if (i === -1) i = ladder.length - 1;
  if (i === 0) i = 1;
  const a = ladder[i - 1];
  const b = ladder[i];
  const t = (sizeUsd - a.sizeUsd) / (b.sizeUsd - a.sizeUsd);
  return a[key] + t * (b[key] - a[key]);
}

export type Tone = "buy" | "prem" | "flat";

export interface MarketView {
  edgePct: number | null;
  effectivePrice: number | null;
  netUsd: number | null;
  /** buy = discount outside band, prem = premium outside band, flat = inside band. */
  tone: Tone;
  /** true when the numbers are last-known values from a feed that is not healthy. */
  dim: boolean;
}

/** Everything the UI needs for one market at one trade size. */
export function viewOf(m: MarketSnapshot, sizeUsd: number, rule: AlertRule): MarketView {
  if (!m.hasData) return { edgePct: null, effectivePrice: null, netUsd: null, tone: "flat", dim: true };
  const edge = interp(m.ladder, sizeUsd, "edgePct");
  const tone: Tone = edge >= rule.rearmPct ? (m.side === "buy" ? "buy" : "prem") : "flat";
  return {
    edgePct: edge,
    effectivePrice: interp(m.ladder, sizeUsd, "effectivePrice"),
    netUsd: (sizeUsd * edge) / 100,
    tone,
    dim: m.feedStatus === "stale" || m.feedStatus === "blind",
  };
}
