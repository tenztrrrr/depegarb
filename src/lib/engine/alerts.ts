import type { AlertRule, AlertState, Side } from "../types";

export const INITIAL_ALERT: AlertState = { phase: "armed", confirmCount: 0, firedTs: null };

/**
 * Alert state machine. Pure, so it can run in the browser today and in a
 * background worker later without changes.
 *
 *   armed     -> fired     edge >= fire for `confirmReads` reads in a row (sends one alert)
 *   fired     -> rearming  edge drops under fire but is still above re-arm
 *   rearming  -> armed     edge <= re-arm (ready to alert again)
 *   rearming  -> fired     edge climbs back over fire (no second alert)
 */
export function stepAlert(
  prev: AlertState,
  edgePct: number,
  side: Side,
  rule: AlertRule,
  now: number,
): { state: AlertState; fired: boolean } {
  const wanted =
    rule.direction === "both" ||
    (rule.direction === "discount" && side === "buy") ||
    (rule.direction === "premium" && side === "sell");
  const edge = wanted ? edgePct : 0;

  if (prev.phase === "armed") {
    if (edge >= rule.firePct) {
      const count = prev.confirmCount + 1;
      if (count >= Math.max(1, rule.confirmReads)) {
        return { state: { phase: "fired", confirmCount: 0, firedTs: now }, fired: true };
      }
      return { state: { ...prev, confirmCount: count }, fired: false };
    }
    return { state: { ...prev, confirmCount: 0 }, fired: false };
  }

  if (edge <= rule.rearmPct) return { state: { ...INITIAL_ALERT }, fired: false };
  const phase = edge >= rule.firePct ? "fired" : "rearming";
  return { state: { ...prev, phase }, fired: false };
}
