import { isLive } from "../adapters/registry";
import { mockGapPct } from "../adapters/mock";
import type { AssetConfig, HistoryRow, MarketConfig, RangeKey } from "../types";
import { liveHistory } from "./tracker";

const MIN = 60_000;
const HOUR = 60 * MIN;

export const RANGES: Record<RangeKey, { ms: number; step: number }> = {
  "1h": { ms: HOUR, step: MIN },
  "24h": { ms: 24 * HOUR, step: 15 * MIN },
  "7d": { ms: 7 * 24 * HOUR, step: HOUR },
  "30d": { ms: 30 * 24 * HOUR, step: 4 * HOUR },
};

/** Spot gap series for one market. Mock markets are synthesised, live ones come from recorded polls. */
export function seriesFor(
  asset: AssetConfig,
  market: MarketConfig,
  from: number,
  to: number,
  step: number,
): { t: number; g: number | null }[] {
  const out: { t: number; g: number | null }[] = [];
  const mock = !isLive(market.source) || !isLive(asset.reference.source);
  if (mock) {
    for (let t = from; t <= to; t += step) out.push({ t, g: mockGapPct(market.id, t) });
    return out;
  }
  const pts = liveHistory.get(market.id) ?? [];
  let i = 0;
  for (let t = from; t <= to; t += step) {
    let last: number | null = null;
    while (i < pts.length && pts[i].t <= t) {
      if (pts[i].t > t - step) last = pts[i].g;
      i++;
    }
    out.push({ t, g: last });
  }
  return out;
}

export function assetHistory(asset: AssetConfig, range: RangeKey, now = Date.now()): HistoryRow[] {
  const { ms, step } = RANGES[range];
  const to = Math.floor(now / step) * step;
  const rows = new Map<number, HistoryRow>();
  for (const m of asset.markets) {
    for (const p of seriesFor(asset, m, to - ms, to, step)) {
      const row = rows.get(p.t) ?? ({ t: p.t } as HistoryRow);
      row[m.id] = p.g;
      rows.set(p.t, row);
    }
  }
  return [...rows.values()];
}
