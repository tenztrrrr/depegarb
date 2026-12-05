import { ASSET_BY_ID } from "../config/assets";
import { INITIAL_ALERT, stepAlert } from "../engine/alerts";
import { interp } from "../engine/compute";
import { fmtPct, fmtTime, fmtUsdCompact } from "../format";
import type { AlertRule, AlertState } from "../types";
import { sendPushover } from "./pushover";
import { getSnapshot } from "./snapshot";

// Server-side alerting. Runs inside the Next.js server process, so alerts reach your
// phone even when no browser tab is open. Uses the same pure state machine as the UI.
const g = globalThis as unknown as {
  __deskWorker?: { started: boolean; phases: Record<string, AlertState>; rules: Record<string, Partial<AlertRule>> };
};
export const workerState = (g.__deskWorker ??= { started: false, phases: {}, rules: {} });

export function startAlertWorker() {
  if (workerState.started || process.env.SERVER_ALERTS === "off") return;
  workerState.started = true;
  let lastTs = 0;

  const tick = async () => {
    try {
      const snap = await getSnapshot();
      if (snap.ts === lastTs) return;
      lastTs = snap.ts;
      for (const m of snap.markets) {
        // Never alert on numbers from a feed that is not healthy.
        if (!m.hasData || m.feedStatus !== "ok") continue;
        const rule = { ...ASSET_BY_ID[m.assetId].alertDefaults, ...workerState.rules[m.assetId] } as AlertRule;
        const edge = interp(m.ladder, rule.sizeUsd, "edgePct");
        const { state, fired } = stepAlert(workerState.phases[m.marketId] ?? INITIAL_ALERT, edge, m.side, rule, snap.ts);
        workerState.phases[m.marketId] = state;
        if (!fired || rule.pushoverPriority == null) continue;
        const dir = m.side === "buy" ? "discount" : "premium";
        const res = await sendPushover(
          `${m.symbol} ${dir} ${fmtPct(edge)} on ${m.chain}`,
          `${fmtPct(edge)} after costs at ${fmtUsdCompact(rule.sizeUsd)} on ${m.venue}. Spot gap ${fmtPct(m.gapSpotPct)}. ${fmtTime(snap.ts)}`,
          rule.pushoverPriority,
        );
        if (!res.delivered) console.warn(`[alerts] Pushover not delivered for ${m.marketId}: ${res.reason}`);
      }
    } catch (e) {
      console.error("[alerts] poll failed:", (e as Error).message);
    }
  };

  const every = Math.max(15_000, Number(process.env.ALERT_POLL_MS ?? 30_000));
  setTimeout(tick, 5000);
  setInterval(tick, every);
  console.log(`[alerts] server-side alerting started, polling every ${every / 1000}s`);
}
