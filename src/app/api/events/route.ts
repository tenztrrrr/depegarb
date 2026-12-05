import { NextResponse } from "next/server";
import { ASSET_BY_ID } from "@/lib/config/assets";
import { detectEvents } from "@/lib/engine/events";
import { seriesFor } from "@/lib/server/history";

export const dynamic = "force-dynamic";

/** Past depeg events over the last 30 days, detected from the gap history. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const asset = ASSET_BY_ID[q.get("asset") ?? ""];
  if (!asset) return NextResponse.json({ error: "Unknown asset" }, { status: 400 });
  const fire = Number(q.get("fire")) || asset.alertDefaults.firePct;
  const rearm = Number(q.get("rearm")) || asset.alertDefaults.rearmPct;
  const step = 15 * 60_000;
  const to = Math.floor(Date.now() / step) * step;
  const events = asset.markets
    .flatMap((m) => detectEvents(m.id, seriesFor(asset, m, to - 30 * 86_400_000, to, step), fire, rearm))
    .sort((a, b) => b.startTs - a.startTs);
  return NextResponse.json({ events });
}
