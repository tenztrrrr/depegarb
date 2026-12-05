import { NextResponse } from "next/server";
import { ASSETS } from "@/lib/config/assets";
import { seriesFor } from "@/lib/server/history";

export const dynamic = "force-dynamic";

/** 24h of spot gap per market at 30 minute steps, for the board sparklines. */
export async function GET() {
  const step = 30 * 60_000;
  const to = Math.floor(Date.now() / step) * step;
  const out: Record<string, (number | null)[]> = {};
  for (const a of ASSETS) {
    for (const m of a.markets) out[m.id] = seriesFor(a, m, to - 24 * 3_600_000, to, step).map((p) => p.g);
  }
  return NextResponse.json(out);
}
