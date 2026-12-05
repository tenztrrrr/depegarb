import { NextResponse } from "next/server";
import { ASSET_BY_ID } from "@/lib/config/assets";
import { workerState } from "@/lib/server/worker";
import type { AlertRule } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The Alerts screen posts its thresholds here so the server-side worker uses the same ones.
 * Held in memory: after a restart the worker uses config defaults until the dashboard is next opened.
 */
export async function POST(req: Request) {
  const body = (await req.json()) as Record<string, Partial<AlertRule>>;
  const clean: Record<string, Partial<AlertRule>> = {};
  for (const [id, r] of Object.entries(body ?? {})) {
    if (!ASSET_BY_ID[id] || typeof r !== "object" || !r) continue;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    clean[id] = {
      firePct: num(r.firePct),
      rearmPct: num(r.rearmPct),
      confirmReads: num(r.confirmReads),
      sizeUsd: num(r.sizeUsd),
      direction: ["both", "discount", "premium"].includes(r.direction as string) ? r.direction : undefined,
      pushoverPriority:
        r.pushoverPriority === null || [-2, -1, 0, 1, 2].includes(r.pushoverPriority as number)
          ? r.pushoverPriority
          : undefined,
    };
    for (const k of Object.keys(clean[id]) as (keyof AlertRule)[]) if (clean[id][k] === undefined) delete clean[id][k];
  }
  workerState.rules = clean;
  return NextResponse.json({ ok: true });
}
