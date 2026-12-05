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

/**
 * Every data source implements this one interface. The mock adapter and the
 * real adapters are interchangeable, so the UI never knows which one it is on.
 *
 * A source that cannot answer a method (for example Hyperliquid has no pool
 * quote for a wrapped token) should throw NotSupportedError.
 */
export interface FeedAdapter {
  readonly source: SourceId;
  readonly mock: boolean;
  /** Spot mid, pool liquidity and pool fee for one market. */
  getPrice(asset: AssetConfig, market: MarketConfig): Promise<PriceRead>;
  /** Fair value for the asset (HL BTC mid, stake-pool NAV, contract NAV). */
  getReference(asset: AssetConfig): Promise<ReferenceRead>;
  /** Average fill price for a trade of `sizeUsd`, fees and price impact included. */
  getQuote(asset: AssetConfig, market: MarketConfig, sizeUsd: number, side: Side): Promise<QuoteRead>;
  /** Cheap liveness probe for the Feed health screen. */
  getHealth(chain: string): Promise<HealthProbe>;
}

export class NotSupportedError extends Error {
  constructor(source: SourceId, method: string) {
    super(`${source} does not support ${method}`);
  }
}

export class NotWiredError extends Error {
  constructor(source: SourceId, method: string) {
    super(`${source}.${method} is a stub. See the TODO in src/lib/adapters/live/`);
  }
}
