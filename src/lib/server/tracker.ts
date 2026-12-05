import { isLive } from "../adapters/registry";
import { ASSETS } from "../config/assets";
import { feedKey } from "../engine/compute";
import type { FeedHealth, FeedStatus, MarketSnapshot, SourceId } from "../types";

interface Rec {
  lastOkTs: number | null;
  lastAttemptTs: number | null;
  latencyMs: number | null;
  error: string | null;
}

// Kept on globalThis so it survives hot reloads in dev. It is process memory only:
// run this as one long-lived Node process (next start), not on serverless.
const g = globalThis as unknown as {
  __deskHealth?: Map<string, Rec>;
  __deskLast?: Map<string, MarketSnapshot>;
  __deskHistory?: Map<string, { t: number; g: number }[]>;
};
export const health = (g.__deskHealth ??= new Map());
export const lastGood = (g.__deskLast ??= new Map());
export const liveHistory = (g.__deskHistory ??= new Map());

export const STALE_AFTER_MIN = Number(process.env.STALE_AFTER_MIN ?? 5);
const TIMEOUT_MS = Number(process.env.FEED_TIMEOUT_MS ?? 8000);

function rec(key: string): Rec {
  let r = health.get(key);
  if (!r) {
    r = { lastOkTs: null, lastAttemptTs: null, latencyMs: null, error: null };
    health.set(key, r);
  }
  return r;
}

/** Run one feed call with a timeout and record the outcome against the feed. */
export async function track<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const r = rec(key);
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const v = await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
      }),
    ]);
    r.lastOkTs = Date.now();
    r.error = null;
    return v;
  } catch (e) {
    r.error = (e as Error).message || "Unknown error";
    throw e;
  } finally {
    clearTimeout(timer);
    r.lastAttemptTs = Date.now();
    r.latencyMs = r.lastAttemptTs - start;
  }
}

/** ok = last read worked. retrying = failing for under N minutes. stale = over N minutes. blind = never read. */
export function statusFrom(error: string | null, lastOkTs: number | null, now: number): FeedStatus {
  if (!error && lastOkTs) return "ok";
  if (!lastOkTs) return "blind";
  return now - lastOkTs > STALE_AFTER_MIN * 60_000 ? "stale" : "retrying";
}

export function listHealth(now: number): FeedHealth[] {
  const feeds = new Map<string, { source: SourceId; chain: string; price: string[]; ref: string[] }>();
  const slot = (source: SourceId, chain: string) => {
    const key = feedKey({ source, chain, params: {} });
    if (!feeds.has(key)) feeds.set(key, { source, chain, price: [], ref: [] });
    return feeds.get(key)!;
  };
  for (const a of ASSETS) {
    slot(a.reference.source, a.reference.chain).ref.push(a.symbol);
    for (const m of a.markets) slot(m.source, m.chain).price.push(a.symbol);
  }
  return [...feeds.entries()].map(([key, f]) => {
    const r = rec(key);
    return {
      key,
      source: f.source,
      chain: f.chain,
      role: f.price.length && f.ref.length ? "price + reference" : f.ref.length ? "reference" : "price",
      usedBy: [...new Set([...f.ref, ...f.price])],
      status: r.lastAttemptTs ? statusFrom(r.error, r.lastOkTs, now) : "blind",
      lastOkTs: r.lastOkTs,
      lastAttemptTs: r.lastAttemptTs,
      latencyMs: r.latencyMs,
      error: r.lastAttemptTs ? r.error : "No read attempted yet",
      mock: !isLive(f.source),
    };
  });
}
