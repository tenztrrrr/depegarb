// Shared data types for the Depeg Arb Desk.
// Convention: every field ending in "Pct" is in percent points (0.42 means 0.42%).

export type AssetKind = "wrapped-btc" | "solana-lst" | "nav-token";

export type SourceId =
  | "hyperliquid"
  | "dexscreener"
  | "kyberswap"
  | "uniswap-v3"
  | "jupiter"
  | "solana-stake-pool"
  | "nav-contract";

/** Unit the asset and its fair value are quoted in. */
export type QuoteUnit = "USD" | "SOL";

/** buy = market is below fair value (discount). sell = market is above (premium). */
export type Side = "buy" | "sell";

export type FeedStatus = "ok" | "retrying" | "stale" | "blind";

export type PushoverPriority = -2 | -1 | 0 | 1 | 2;

export interface VenueLink {
  label: string;
  url: string;
}

/** Points at one data source on one chain. Health is tracked per source and chain. */
export interface SourceRef {
  source: SourceId;
  chain: string;
  /** Adapter specific parameters (pool address, mint, coin, contract method...). */
  params: Record<string, string>;
}

export interface ReferenceConfig extends SourceRef {
  label: string;
}

export interface MarketConfig extends SourceRef {
  id: string;
  venue: string;
  links: VenueLink[];
}

export interface AlertRule {
  firePct: number;
  rearmPct: number;
  confirmReads: number;
  sizeUsd: number;
  direction: "both" | "discount" | "premium";
  inApp: boolean;
  /** null = Pushover off for this asset. */
  pushoverPriority: PushoverPriority | null;
}

/** One config entry = one asset. Adding an asset never needs new code. */
export interface AssetConfig {
  id: string;
  symbol: string;
  name: string;
  kind: AssetKind;
  quoteUnit: QuoteUnit;
  reference: ReferenceConfig;
  markets: MarketConfig[];
  route: { discount: string; premium: string };
  alertDefaults: AlertRule;
}

// ---------- adapter reads ----------

export interface PriceRead {
  mid: number;
  liquidityUsd: number;
  feeBps: number;
}

export interface ReferenceRead {
  value: number;
  /** USD value of one quote unit (1 for USD, SOL price for SOL). */
  usdPerUnit: number;
  source: string;
}

export interface QuoteRead {
  sizeUsd: number;
  side: Side;
  /** Average fill price including fees and price impact, in the quote unit. */
  effectivePrice: number;
  feeBps: number;
  impactBps: number;
}

export interface HealthProbe {
  ok: boolean;
  latencyMs: number;
  error: string | null;
}

// ---------- snapshot sent to the UI ----------

export interface LadderPoint {
  sizeUsd: number;
  effectivePrice: number;
  /** Gap left after fees and impact at this size. Positive = still profitable. */
  edgePct: number;
  impactBps: number;
}

export interface MarketSnapshot {
  marketId: string;
  assetId: string;
  symbol: string;
  kind: AssetKind;
  chain: string;
  venue: string;
  quoteUnit: QuoteUnit;
  feedKey: string;
  refFeedKey: string;
  mock: boolean;

  feedStatus: FeedStatus;
  error: string | null;
  lastOkTs: number | null;
  /** false until the first successful read. Numbers below are then zero. */
  hasData: boolean;

  spotMid: number;
  reference: number;
  referenceSource: string;
  usdPerUnit: number;
  gapSpotPct: number;
  /** Gap per token in USD (market minus fair value). */
  gapUsd: number;
  side: Side;
  liquidityUsd: number;
  feeBps: number;
  ladder: LadderPoint[];
  /** Largest size where the average fill still beats fair value. */
  maxSizeUsd: number;
  /** true when the gap is still open at the top of the ladder. */
  maxSizeCapped: boolean;
}

export interface FeedHealth {
  key: string;
  source: SourceId;
  chain: string;
  role: "price" | "reference" | "price + reference";
  usedBy: string[];
  status: FeedStatus;
  lastOkTs: number | null;
  lastAttemptTs: number | null;
  latencyMs: number | null;
  error: string | null;
  mock: boolean;
}

export interface DeskSnapshot {
  ts: number;
  staleAfterMin: number;
  /** true when the server itself evaluates alerts and sends Pushover. */
  serverAlerting: boolean;
  markets: MarketSnapshot[];
  health: FeedHealth[];
}

// ---------- history and events ----------

export type RangeKey = "1h" | "24h" | "7d" | "30d";

/** { t, [marketId]: spot gap in percent or null } */
export type HistoryRow = { t: number } & Record<string, number | null>;

export interface DepegEvent {
  marketId: string;
  startTs: number;
  endTs: number | null;
  peakPct: number;
  durationMs: number;
  resolution: string;
}

// ---------- alerts ----------

export type AlertPhase = "armed" | "fired" | "rearming";

export interface AlertState {
  phase: AlertPhase;
  confirmCount: number;
  firedTs: number | null;
}

export interface AlertLogEntry {
  id: string;
  ts: number;
  assetId: string;
  marketId: string;
  symbol: string;
  chain: string;
  venue: string;
  side: Side;
  edgePct: number;
  gapSpotPct: number;
  sizeUsd: number;
  inApp: boolean;
  pushover: "off" | "pending" | "sent" | "not-configured" | "failed" | "server";
}
