import { NextResponse } from "next/server";
import { sendPushover } from "@/lib/server/pushover";

export const dynamic = "force-dynamic";

/** Sends one Pushover notification (used by the test button and by browser-side alerts). */
export async function POST(req: Request) {
  const { title, message, priority = 0 } = (await req.json()) as {
    title: string;
    message: string;
    priority?: number;
  };
  return NextResponse.json(await sendPushover(String(title).slice(0, 200), String(message).slice(0, 900), priority));
}
