import { adapterFor, isLive } from "../adapters/registry";
import { ASSETS } from "../config/assets";
import { LADDER, edgePct, feedKey, maxSizeFromLadder } from "../engine/compute";
import type { AssetConfig, DeskSnapshot, MarketConfig, MarketSnapshot, ReferenceRead } from "../types";
import { STALE_AFTER_MIN, lastGood, listHealth, liveHistory, statusFrom, track } from "./tracker";

const HISTORY_CAP = 50_000;

/**
 * One poll of every market. Each market is read independently and readMarket
 * never throws, so one failing feed can never block or delay the others.
 */
export async function buildSnapshot(): Promise<DeskSnapshot> {
  const refs = new Map<string, Promise<ReferenceRead>>();
  // Fair value is read once per asset and shared by its markets.
  const refFor = (a: AssetConfig) => {
    let p = refs.get(a.id);
    if (!p) {
      p = track(feedKey(a.reference), () => adapterFor(a.reference.source).getReference(a));
      refs.set(a.id, p);
    }
    return p;
  };

  const markets = await Promise.all(ASSETS.flatMap((a) => a.markets.map((m) => readMarket(a, m, () => refFor(a)))));
  const now = Date.now();
  return {
    ts: now,
    staleAfterMin: STALE_AFTER_MIN,
    serverAlerting: process.env.SERVER_ALERTS !== "off",
    markets,
    health: listHealth(now),
  };
}

// Browser tabs and the alert worker share one poll, so upstream APIs are not hit once per reader.
const TTL_MS = Number(process.env.SNAPSHOT_TTL_MS ?? 10_000);
const snapCache = globalThis as unknown as { __deskSnap?: { t: number; p: Promise<DeskSnapshot> } };

export function getSnapshot(): Promise<DeskSnapshot> {
  if (!snapCache.__deskSnap || Date.now() - snapCache.__deskSnap.t > TTL_MS) {
    snapCache.__deskSnap = { t: Date.now(), p: buildSnapshot() };
  }
  return snapCache.__deskSnap.p;
}

async function readMarket(
  a: AssetConfig,
  m: MarketConfig,
  ref: () => Promise<ReferenceRead>,
): Promise<MarketSnapshot> {
  const key = feedKey(m);
  const refKey = feedKey(a.reference);
  const adapter = adapterFor(m.source);
  const ids = {
    marketId: m.id,
    assetId: a.id,
    symbol: a.symbol,
    kind: a.kind,
    chain: m.chain,
    venue: m.venue,
    quoteUnit: a.quoteUnit,
    feedKey: key,
    refFeedKey: refKey,
    mock: !isLive(m.source) || !isLive(a.reference.source),
  };

  try {
    const [r, p] = await Promise.all([
      ref().catch((e) => {
        throw new Error(`Reference feed ${refKey}: ${(e as Error).message}`);
      }),
      track(key, () => adapter.getPrice(a, m)),
    ]);
    const rawGap = ((p.mid - r.value) / r.value) * 100;
    if (Math.abs(rawGap) > 25) {
      throw new Error(
        `Implausible price ${p.mid.toPrecision(6)} vs fair value ${r.value.toPrecision(6)}. Check the token address and decimals.`,
      );
    }
    const side = p.mid < r.value ? "buy" : "sell";
    const quotes = await track(key, () => Promise.all(LADDER.map((s) => adapter.getQuote(a, m, s, side))));
    const ladder = quotes.map((q) => ({
      sizeUsd: q.sizeUsd,
      effectivePrice: q.effectivePrice,
      edgePct: edgePct(side, q.effectivePrice, r.value),
      impactBps: q.impactBps,
    }));
    const max = maxSizeFromLadder(ladder);
    const now = Date.now();
    const snap: MarketSnapshot = {
      ...ids,
      feedStatus: "ok",
      error: null,
      lastOkTs: now,
      hasData: true,
      spotMid: p.mid,
      reference: r.value,
      referenceSource: r.source,
      usdPerUnit: r.usdPerUnit,
      gapSpotPct: ((p.mid - r.value) / r.value) * 100,
      gapUsd: (p.mid - r.value) * r.usdPerUnit,
      side,
      liquidityUsd: p.liquidityUsd,
      feeBps: p.feeBps,
      ladder,
      maxSizeUsd: max.size,
      maxSizeCapped: max.capped,
    };
    lastGood.set(m.id, snap);
    if (!ids.mock) recordHistory(m.id, now, snap.gapSpotPct);
    return snap;
  } catch (e) {
    // Keep showing the last good numbers, clearly flagged, instead of dropping the row.
    const last = lastGood.get(m.id);
    const error = (e as Error).message || "Unknown error";
    const lastOkTs = last?.lastOkTs ?? null;
    return {
      ...(last ?? blank()),
      ...ids,
      feedStatus: statusFrom(error, lastOkTs, Date.now()),
      error,
      lastOkTs,
      hasData: !!last,
    };
  }
}

function recordHistory(marketId: string, t: number, gap: number) {
  // TODO: replace with a durable store (SQLite or Postgres) so history survives restarts.
  let arr = liveHistory.get(marketId);
  if (!arr) liveHistory.set(marketId, (arr = []));
  arr.push({ t, g: gap });
  if (arr.length > HISTORY_CAP) arr.splice(0, arr.length - HISTORY_CAP);
}

function blank() {
  return {
    spotMid: 0,
    reference: 0,
    referenceSource: "",
    usdPerUnit: 1,
    gapSpotPct: 0,
    gapUsd: 0,
    side: "buy" as const,
    liquidityUsd: 0,
    feeBps: 0,
    ladder: [],
    maxSizeUsd: 0,
    maxSizeCapped: false,
  };
}
