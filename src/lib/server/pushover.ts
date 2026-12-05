/** Sends one Pushover notification. Keys come from env vars only and never reach the browser. */
export async function sendPushover(
  title: string,
  message: string,
  priority = 0,
): Promise<{ delivered: boolean; reason: string | null }> {
  const token = process.env.PUSHOVER_APP_TOKEN;
  const user = process.env.PUSHOVER_USER_KEY;
  if (!token || !user) return { delivered: false, reason: "not-configured" };

  const body = new URLSearchParams({ token, user, title, message, priority: String(priority) });
  if (priority === 2) {
    // Emergency priority must say how often to repeat and when to give up (seconds).
    body.set("retry", "60");
    body.set("expire", "1800");
  }
  if (process.env.DESK_URL) body.set("url", process.env.DESK_URL);
  try {
    const r = await fetch("https://api.pushover.net/1/messages.json", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(8000),
    });
    return { delivered: r.ok, reason: r.ok ? null : `HTTP ${r.status}` };
  } catch (e) {
    return { delivered: false, reason: (e as Error).message };
  }
}
