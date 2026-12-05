import type { SourceId } from "../types";
import {
  DexscreenerAdapter,
  HyperliquidAdapter,
  JupiterAdapter,
  KyberswapAdapter,
  NavContractAdapter,
  SolanaStakePoolAdapter,
  UniswapV3Adapter,
} from "./live";
import { MockAdapter } from "./mock";
import type { FeedAdapter } from "./types";

const LIVE: Record<SourceId, () => FeedAdapter> = {
  hyperliquid: () => new HyperliquidAdapter(),
  dexscreener: () => new DexscreenerAdapter(),
  kyberswap: () => new KyberswapAdapter(),
  "uniswap-v3": () => new UniswapV3Adapter(),
  jupiter: () => new JupiterAdapter(),
  "solana-stake-pool": () => new SolanaStakePoolAdapter(),
  "nav-contract": () => new NavContractAdapter(),
};

const cache = new Map<string, FeedAdapter>();

/**
 * Sources listed in LIVE_SOURCES use the real adapter. Everything else is mock.
 * Default: every implemented source is live (all public, no key needed). Set LIVE_SOURCES=none for all mock.
 */
export function isLive(source: SourceId): boolean {
  return (process.env.LIVE_SOURCES ?? "hyperliquid,kyberswap,jupiter,solana-stake-pool,nav-contract")
    .split(",")
    .map((s) => s.trim())
    .includes(source);
}

export function adapterFor(source: SourceId): FeedAdapter {
  const key = `${source}:${isLive(source) ? "live" : "mock"}`;
  let a = cache.get(key);
  if (!a) {
    a = isLive(source) ? LIVE[source]() : new MockAdapter(source);
    cache.set(key, a);
  }
  return a;
}
