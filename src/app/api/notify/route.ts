import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Sends one Pushover notification. Keys stay on the server:
 * PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY in .env.local.
 */
export async function POST(req: Request) {
  const { title, message, priority = 0 } = (await req.json()) as {
    title: string;
    message: string;
    priority?: number;
  };
  const token = process.env.PUSHOVER_APP_TOKEN;
  const user = process.env.PUSHOVER_USER_KEY;
  if (!token || !user) return NextResponse.json({ delivered: false, reason: "not-configured" });

  const body = new URLSearchParams({ token, user, title, message, priority: String(priority) });
  if (priority === 2) {
    // Emergency priority must say how often to repeat and when to give up (seconds).
    body.set("retry", "60");
    body.set("expire", "1800");
  }
  try {
    const r = await fetch("https://api.pushover.net/1/messages.json", { method: "POST", body });
    return NextResponse.json({ delivered: r.ok, reason: r.ok ? null : `HTTP ${r.status}` });
  } catch (e) {
    return NextResponse.json({ delivered: false, reason: (e as Error).message });
  }
}
