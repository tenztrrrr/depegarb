import { NextResponse } from "next/server";
import { ASSET_BY_ID } from "@/lib/config/assets";
import { RANGES, assetHistory } from "@/lib/server/history";
import type { RangeKey } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const asset = ASSET_BY_ID[q.get("asset") ?? ""];
  const range = (q.get("range") ?? "24h") as RangeKey;
  if (!asset || !RANGES[range]) return NextResponse.json({ error: "Unknown asset or range" }, { status: 400 });
  return NextResponse.json({ rows: assetHistory(asset, range) });
}
