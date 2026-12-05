import type { DepegEvent } from "../types";
import { fmtDuration } from "../format";

/**
 * Turn a gap series into discrete depeg events.
 * An event opens when |gap| reaches the fire level and closes when it falls back to the re-arm level.
 */
export function detectEvents(
  marketId: string,
  points: { t: number; g: number | null }[],
  firePct: number,
  rearmPct: number,
): DepegEvent[] {
  const out: DepegEvent[] = [];
  let open: { start: number; peak: number } | null = null;
  let lastT = 0;

  for (const p of points) {
    if (p.g == null) continue;
    lastT = p.t;
    const mag = Math.abs(p.g);
    if (!open) {
      if (mag >= firePct) open = { start: p.t, peak: p.g };
      continue;
    }
    if (mag > Math.abs(open.peak)) open.peak = p.g;
    if (mag <= rearmPct) {
      const durationMs = p.t - open.start;
      out.push({
        marketId,
        startTs: open.start,
        endTs: p.t,
        peakPct: open.peak,
        durationMs,
        resolution: `Closed back inside ${rearmPct.toFixed(2)}% after ${fmtDuration(durationMs)}`,
      });
      open = null;
    }
  }

  if (open) {
    out.push({
      marketId,
      startTs: open.start,
      endTs: null,
      peakPct: open.peak,
      durationMs: lastT - open.start,
      resolution: "Still open",
    });
  }
  return out.reverse();
}
