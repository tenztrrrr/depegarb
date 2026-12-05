import { NextResponse } from "next/server";
import { adapterFor } from "@/lib/adapters/registry";
import { listHealth } from "@/lib/server/tracker";

export const dynamic = "force-dynamic";

/** Active probe of every feed, on demand from the Feed health screen. */
export async function POST() {
  const feeds = listHealth(Date.now());
  const probes = await Promise.all(
    feeds.map(async (f) => {
      try {
        return [f.key, await adapterFor(f.source).getHealth(f.chain)] as const;
      } catch (e) {
        return [f.key, { ok: false, latencyMs: 0, error: (e as Error).message }] as const;
      }
    }),
  );
  return NextResponse.json({ ts: Date.now(), probes: Object.fromEntries(probes) });
}
