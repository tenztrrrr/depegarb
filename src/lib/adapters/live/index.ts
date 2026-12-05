import type {
  AssetConfig,
  HealthProbe,
  MarketConfig,
  PriceRead,
  QuoteRead,
  ReferenceRead,
  Side,
  SourceId,
} from "../../types";
import { NotSupportedError, NotWiredError, type FeedAdapter } from "../types";

// ---------------------------------------------------------------------------
// REAL ADAPTERS (stubs). Each one implements the same FeedAdapter interface as
// the mock. Fill in the TODOs, then switch a source on with
//   LIVE_SOURCES=hyperliquid,jupiter
// in .env.local. Sources not listed keep using the mock, so you can wire one
// feed at a time. Secrets and RPC URLs come from env vars only.
// ---------------------------------------------------------------------------

abstract class LiveAdapter implements FeedAdapter {
  abstract readonly source: SourceId;
  readonly mock = false;

  async getPrice(_asset: AssetConfig, _market: MarketConfig): Promise<PriceRead> {
    throw new NotSupportedError(this.source, "getPrice");
  }
  async getReference(_asset: AssetConfig): Promise<ReferenceRead> {
    throw new NotSupportedError(this.source, "getReference");
  }
  async getQuote(_asset: AssetConfig, _market: MarketConfig, _sizeUsd: number, _side: Side): Promise<QuoteRead> {
    throw new NotSupportedError(this.source, "getQuote");
  }
  async getHealth(_chain: string): Promise<HealthProbe> {
    return { ok: false, latencyMs: 0, error: `${this.source} adapter is not wired yet` };
  }
}

/** Reference for wrapped BTC: Hyperliquid BTC perp mid. No API key needed. */
export class HyperliquidAdapter extends LiveAdapter {
  readonly source = "hyperliquid" as const;

  async getReference(_asset: AssetConfig): Promise<ReferenceRead> {
    // TODO: POST https://api.hyperliquid.xyz/info  body {"type":"allMids"}
    //   -> { BTC: "96012.5", ... }. Use Number(mids[asset.reference.params.coin]).
    //   Return { value, usdPerUnit: 1, source: "Hyperliquid BTC perp mid" }.
    //   Optional: also read funding via {"type":"metaAndAssetCtxs"} to show hedge carry.
    throw new NotWiredError(this.source, "getReference");
  }
  // TODO getHealth: time the same allMids call.
}

/** Spot price and liquidity for any pool Dexscreener indexes. Public API, rate limited. */
export class DexscreenerAdapter extends LiveAdapter {
  readonly source = "dexscreener" as const;

  async getPrice(_asset: AssetConfig, _market: MarketConfig): Promise<PriceRead> {
    // TODO: GET https://api.dexscreener.com/latest/dex/pairs/{chain}/{market.params.pool}
    //   -> pair.priceUsd (or priceNative for SOL-quoted LSTs), pair.liquidity.usd.
    //   Fee tier is not in the response, so put it in market.params.feeBps.
    throw new NotWiredError(this.source, "getPrice");
  }
  async getQuote(_asset: AssetConfig, _market: MarketConfig, _sizeUsd: number, _side: Side): Promise<QuoteRead> {
    // TODO: Dexscreener has no quote endpoint. Either estimate impact from
    //   liquidity.usd (constant-product approximation, as the mock does) or call an
    //   aggregator quote API for this chain and return its average fill price.
    throw new NotWiredError(this.source, "getQuote");
  }
}

/** Exact pool price and quotes for Uniswap v3 style pools over JSON-RPC. */
export class UniswapV3Adapter extends LiveAdapter {
  readonly source = "uniswap-v3" as const;

  /** RPC URL per chain, e.g. ETH_RPC_URL, BASE_RPC_URL, ARBITRUM_RPC_URL, ARC_RPC_URL. */
  protected rpcUrl(chain: string): string {
    const name = `${chain === "ethereum" ? "ETH" : chain.toUpperCase()}_RPC_URL`;
    const url = process.env[name];
    if (!url) throw new Error(`Missing env var ${name}`);
    return url;
  }

  async getPrice(_asset: AssetConfig, _market: MarketConfig): Promise<PriceRead> {
    // TODO: eth_call slot0() on market.params.pool -> sqrtPriceX96.
    //   price = (sqrtPriceX96 / 2^96)^2, adjusted for token decimals and token order.
    //   If the pool is quoted in WETH or USDC rather than BTC, convert to USD.
    //   Liquidity: balanceOf(pool) for both tokens, valued in USD. Fee: pool.fee() / 100 bps.
    throw new NotWiredError(this.source, "getPrice");
  }
  async getQuote(_asset: AssetConfig, _market: MarketConfig, _sizeUsd: number, _side: Side): Promise<QuoteRead> {
    // TODO: eth_call QuoterV2.quoteExactInputSingle for the size.
    //   effectivePrice = amountIn / amountOut in quote units. The poller asks for nine
    //   sizes per market per poll, so batch them with Multicall3 in one RPC request.
    throw new NotWiredError(this.source, "getQuote");
  }
}

/** Route-level price and quotes for Solana tokens. */
export class JupiterAdapter extends LiveAdapter {
  readonly source = "jupiter" as const;

  async getPrice(_asset: AssetConfig, _market: MarketConfig): Promise<PriceRead> {
    // TODO: Jupiter quote API with a small amount (for example 1 SOL) from SOL to
    //   market.params.mint gives the spot price in SOL. Liquidity is not returned, so
    //   read TVL of the main pool (Dexscreener) or put an estimate in params.
    //   Send JUPITER_API_KEY if your plan needs one.
    throw new NotWiredError(this.source, "getPrice");
  }
  async getQuote(_asset: AssetConfig, _market: MarketConfig, _sizeUsd: number, _side: Side): Promise<QuoteRead> {
    // TODO: Jupiter quote API with amount = sizeUsd converted to SOL lamports (buy)
    //   or to LST units (sell). effectivePrice = SOL paid / LST received.
    //   Fees and price impact are already inside outAmount.
    throw new NotWiredError(this.source, "getQuote");
  }
}

/** Fair value for Solana LSTs: the stake-pool exchange rate. */
export class SolanaStakePoolAdapter extends LiveAdapter {
  readonly source = "solana-stake-pool" as const;

  async getReference(_asset: AssetConfig): Promise<ReferenceRead> {
    // TODO: getAccountInfo(asset.reference.params.stakePool) on SOLANA_RPC_URL.
    //   SPL stake pool layout: NAV = totalLamports / poolTokenSupply.
    //   Marinade and Sanctum Infinity use their own state layouts, so branch on a
    //   params.layout field ("spl" | "marinade" | "sanctum-infinity").
    //   usdPerUnit = SOL price (reuse the Hyperliquid allMids SOL mid).
    throw new NotWiredError(this.source, "getReference");
  }
}

/** Fair value for NAV-backed tokens: one read-only contract call. */
export class NavContractAdapter extends LiveAdapter {
  readonly source = "nav-contract" as const;

  async getReference(_asset: AssetConfig): Promise<ReferenceRead> {
    // TODO: eth_call on asset.reference.params.contract.
    //   method "backingPerToken": call it with no arguments.
    //   method "convertToAssets": call convertToAssets(10^decimals) for one share.
    //   Scale by the underlying's decimals. If the underlying is not USD, convert.
    throw new NotWiredError(this.source, "getReference");
  }
}
