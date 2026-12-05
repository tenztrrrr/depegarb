import { NextResponse } from "next/server";
import { buildSnapshot } from "@/lib/server/snapshot";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await buildSnapshot(), { headers: { "Cache-Control": "no-store" } });
}
