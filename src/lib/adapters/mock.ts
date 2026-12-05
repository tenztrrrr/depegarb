import { feedKey } from "../engine/compute";
import type {
  AssetConfig,
  HealthProbe,
  MarketConfig,
  PriceRead,
  QuoteRead,
  ReferenceRead,
  Side,
  SourceId,
} from "../types";
import type { FeedAdapter } from "./types";

// ---------------------------------------------------------------------------
// MOCK ADAPTER. EXAMPLE DATA ONLY, NOT REAL PRICES.
//
// Everything here is a deterministic function of the clock, so the server
// needs no state and history for any range can be generated on demand.
// Each market's gap is a mean level plus two slow waves, per-poll jitter and
// occasional depeg "events" (sharp move, slow decay).
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const TWO_PI = Math.PI * 2;
const T0 = Date.UTC(2026, 0, 1);

/** Stable pseudo-random number in [0, 1) from a string. */
export function hash01(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) {
    x ^= s.charCodeAt(i);
    x = Math.imul(x, 16777619);
  }
  x ^= x >>> 13;
  x = Math.imul(x, 0x5bd1e995);
  x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}

interface Profile {
  bias: number; // mean gap, percent
  a1: number; // slow wave amplitude, percent
  t1: number; // slow wave period, hours
  a2: number;
  t2: number;
  jitter: number;
  liq: number; // pool TVL in USD
  feeBps: number;
  conc: number; // concentrated-liquidity multiplier on depth
  eventProb: number;
  eventSign: number;
}

const P = (bias: number, a1: number, t1: number, liq: number, feeBps: number, conc: number): Partial<Profile> => ({
  bias,
  a1,
  t1,
  liq,
  feeBps,
  conc,
});

const PROFILES: Record<string, Partial<Profile>> = {
  "cirBTC-arc": { ...P(-0.3, 0.3, 9, 2.4e6, 5, 4), eventProb: 0.8 },
  "cirBTC-ethereum": P(-0.08, 0.1, 13, 9e6, 5, 6),
  "cbBTC-base": P(0.02, 0.06, 8, 38e6, 5, 8),
  "cbBTC-ethereum": P(0.0, 0.05, 10, 55e6, 5, 8),
  "WBTC-ethereum": P(-0.03, 0.07, 12, 120e6, 5, 8),
  "tBTC-arbitrum": P(-0.1, 0.12, 9, 3e6, 5, 4),
  "tBTC-ethereum": P(-0.12, 0.15, 14, 6e6, 5, 4),
  "LBTC-ethereum": { ...P(-0.32, 0.22, 11, 14e6, 5, 5), eventProb: 0.6 },
  "jitoSOL-solana": P(-0.03, 0.05, 9, 60e6, 1, 10),
  "mSOL-solana": { ...P(-0.22, 0.18, 7, 18e6, 2, 6), eventProb: 0.6 },
  "INF-solana": { ...P(0.15, 0.2, 10, 4e6, 4, 3), eventSign: 1 },
  "JupSOL-solana": P(-0.02, 0.04, 12, 30e6, 1, 10),
  "exTBILL-ethereum": { ...P(0.45, 0.35, 15, 1.2e6, 5, 3), eventSign: 1 },
  "exVAULT-base": P(-0.7, 0.4, 19, 3e6, 30, 2),
};

function profile(id: string): Profile {
  const h = (k: string) => hash01(`${id}:${k}`);
  return {
    bias: (h("bias") - 0.6) * 0.4,
    a1: 0.05 + h("a1") * 0.2,
    t1: 6 + h("t1") * 12,
    a2: 0.02 + h("a2") * 0.08,
    t2: 1.2 + h("t2") * 2,
    jitter: 0.02,
    liq: 1e6 + h("liq") * 2e7,
    feeBps: 5,
    conc: 4,
    eventProb: 0.4,
    eventSign: -1,
    ...PROFILES[id],
  };
}

/** A depeg pulse: ramps to the peak in the first 10% of its life, then decays. */
function eventPulse(id: string, p: Profile, t: number): number {
  const slotLen = 5 * 24 * HOUR;
  const slot = Math.floor(t / slotLen);
  let out = 0;
  for (const k of [slot - 1, slot]) {
    const h = (s: string) => hash01(`${id}:ev:${k}:${s}`);
    if (h("on") > p.eventProb) continue;
    const start = k * slotLen + h("start") * slotLen * 0.8;
    const dur = (0.5 + h("dur") * 9) * HOUR;
    const x = (t - start) / dur;
    if (x < 0 || x > 1) continue;
    const peak = p.eventSign * (0.5 + h("peak") * 1.6);
    out += peak * (x < 0.1 ? x / 0.1 : Math.exp((-4 * (x - 0.1)) / 0.9));
  }
  return out;
}

/** Spot gap versus fair value, in percent, for any market at any time. */
export function mockGapPct(marketId: string, t: number): number {
  const p = profile(marketId);
  const hrs = t / HOUR;
  const ph = (k: string) => hash01(`${marketId}:ph:${k}`) * TWO_PI;
  return (
    p.bias +
    p.a1 * Math.sin((TWO_PI * hrs) / p.t1 + ph("1")) +
    p.a2 * Math.sin((TWO_PI * hrs) / p.t2 + ph("2")) +
    p.jitter * (hash01(`${marketId}:j:${Math.floor(t / 30_000)}`) - 0.5) * 2 +
    eventPulse(marketId, p, t)
  );
}

const NAV0: Record<string, [number, number]> = {
  // [NAV at 1 Jan 2026, annual growth]. Illustrative only.
  jitoSOL: [1.262, 0.072],
  mSOL: [1.358, 0.068],
  INF: [1.412, 0.078],
  JupSOL: [1.168, 0.075],
  exTBILL: [1.0431, 0.046],
  exVAULT: [1.0872, 0.065],
};

export function mockReference(asset: AssetConfig, t: number): ReferenceRead {
  const hrs = t / HOUR;
  const tick = (hash01(`${asset.id}:r:${Math.floor(t / 30_000)}`) - 0.5) * 2;
  if (asset.kind === "wrapped-btc") {
    const btc = 96_000 + 1800 * Math.sin(hrs / 31) + 600 * Math.sin(hrs / 5.3) + 25 * tick;
    return { value: btc, usdPerUnit: 1, source: `${asset.reference.label} (mock)` };
  }
  const [nav0, apr] = NAV0[asset.id] ?? [1 + hash01(asset.id) * 0.3, 0.06];
  const nav = nav0 * (1 + (apr * (t - T0)) / (365 * 24 * HOUR));
  const solUsd = 182 + 6 * Math.sin(hrs / 17) + 0.15 * tick;
  return {
    value: nav,
    usdPerUnit: asset.quoteUnit === "SOL" ? solUsd : 1,
    source: `${asset.reference.label} (mock)`,
  };
}

/** Simulated outages so the stale and blind states can be seen. Set MOCK_FAILURES=off to disable. */
function simulatedFailure(key: string, t: number): string | null {
  if (process.env.MOCK_FAILURES === "off") return null;
  if (key === "uniswap-v3:arbitrum") return "RPC 429 Too Many Requests (simulated outage)";
  if (key === "dexscreener:solana" && Math.floor(t / 60_000) % 15 < 7) return "HTTP 503 from API (simulated flaky feed)";
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class MockAdapter implements FeedAdapter {
  readonly mock = true;
  constructor(readonly source: SourceId) {}

  private async gate(key: string): Promise<number> {
    const t = Date.now();
    await sleep(15 + hash01(`${key}:${t}`) * 120);
    const fail = simulatedFailure(key, t);
    if (fail) throw new Error(fail);
    return t;
  }

  private read(asset: AssetConfig, market: MarketConfig, t: number) {
    const p = profile(market.id);
    const ref = mockReference(asset, t);
    const mid = ref.value * (1 + mockGapPct(market.id, t) / 100);
    const liquidityUsd = p.liq * (1 + 0.05 * Math.sin(t / HOUR / 7));
    return { p, ref, mid, liquidityUsd };
  }

  async getPrice(asset: AssetConfig, market: MarketConfig): Promise<PriceRead> {
    const t = await this.gate(feedKey(market));
    const { p, mid, liquidityUsd } = this.read(asset, market, t);
    return { mid, liquidityUsd, feeBps: p.feeBps };
  }

  async getReference(asset: AssetConfig): Promise<ReferenceRead> {
    const t = await this.gate(feedKey(asset.reference));
    return mockReference(asset, t);
  }

  async getQuote(asset: AssetConfig, market: MarketConfig, sizeUsd: number, side: Side): Promise<QuoteRead> {
    const t = Date.now();
    await sleep(5 + hash01(`${market.id}:${sizeUsd}:${t}`) * 40);
    const { p, mid, liquidityUsd } = this.read(asset, market, t);
    // Average-fill impact of a constant-product pool, scaled for concentrated liquidity.
    const impact = sizeUsd / (liquidityUsd * p.conc);
    const cost = p.feeBps / 10_000 + impact;
    return {
      sizeUsd,
      side,
      effectivePrice: side === "buy" ? mid * (1 + cost) : mid * (1 - cost),
      feeBps: p.feeBps,
      impactBps: impact * 10_000,
    };
  }

  async getHealth(chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      await this.gate(`${this.source}:${chain}`);
      return { ok: true, latencyMs: Date.now() - start, error: null };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - start, error: (e as Error).message };
    }
  }
}
