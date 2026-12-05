import { NextResponse } from "next/server";
import { buildSnapshot } from "@/lib/server/snapshot";
import type { DeskSnapshot } from "@/lib/types";

export const dynamic = "force-dynamic";

// Several tabs or devices share one poll, so the upstream APIs are not hit once per viewer.
const TTL_MS = Number(process.env.SNAPSHOT_TTL_MS ?? 10_000);
const g = globalThis as unknown as { __deskSnap?: { t: number; p: Promise<DeskSnapshot> } };

export async function GET() {
  if (!g.__deskSnap || Date.now() - g.__deskSnap.t > TTL_MS) {
    g.__deskSnap = { t: Date.now(), p: buildSnapshot() };
  }
  return NextResponse.json(await g.__deskSnap.p, { headers: { "Cache-Control": "no-store" } });
}
