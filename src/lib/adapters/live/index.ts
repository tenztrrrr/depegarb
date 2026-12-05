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
// REAL ADAPTERS. Each one implements the same FeedAdapter interface as the mock.
// Hyperliquid and KyberSwap are implemented and live by default (public, no key).
// The rest are stubs: fill in the TODOs, then add the source to LIVE_SOURCES, e.g.
//   LIVE_SOURCES=hyperliquid,kyberswap,jupiter
// Sources not listed keep using the mock, so you can wire one feed at a time.
// Secrets and RPC URLs come from env vars only.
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

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(7000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return (await res.json()) as T;
}

/** Runs at most `max` async jobs at once, so a poll does not burst a public API. */
function limiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await job();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

/** Reference for wrapped BTC: Hyperliquid BTC perp mid. Public API, no key. LIVE. */
export class HyperliquidAdapter extends LiveAdapter {
  readonly source = "hyperliquid" as const;
  private cached: { t: number; p: Promise<Record<string, string>> } | null = null;

  private mids(): Promise<Record<string, string>> {
    if (!this.cached || Date.now() - this.cached.t > 5000) {
      const p = fetchJson<Record<string, string>>("https://api.hyperliquid.xyz/info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "allMids" }),
      });
      this.cached = { t: Date.now(), p };
      p.catch(() => (this.cached = null));
    }
    return this.cached.p;
  }

  async getReference(asset: AssetConfig): Promise<ReferenceRead> {
    const coin = asset.reference.params.coin ?? "BTC";
    const value = Number((await this.mids())[coin]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`Hyperliquid returned no mid for ${coin}`);
    return { value, usdPerUnit: 1, source: `Hyperliquid ${coin} perp mid` };
  }

  async getHealth(_chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      this.cached = null;
      await this.mids();
      return { ok: true, latencyMs: Date.now() - start, error: null };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - start, error: (e as Error).message };
    }
  }
}

interface KyberRoute {
  code: number;
  message: string;
  data?: { routeSummary?: { amountIn: string; amountOut: string; gasUsd?: string } };
}

/**
 * Executable quotes from the KyberSwap aggregator (best route across DEXs on the chain),
 * token against USDC. Public API, no key. LIVE. USDC is treated as 1 USD.
 * market.params: token, decimals, quote (USDC address), quoteDecimals.
 */
export class KyberswapAdapter extends LiveAdapter {
  readonly source = "kyberswap" as const;
  private limit = limiter(4);
  private routes = new Map<string, { t: number; p: Promise<{ out: number; gasUsd: number }> }>();
  private mids = new Map<string, number>();

  /** Raw route: how much `tokenOut` (in whole units) you get for `amountIn` base units of `tokenIn`. */
  private route(chain: string, tokenIn: string, tokenOut: string, amountIn: bigint, outDecimals: number) {
    const key = `${chain}:${tokenIn}:${tokenOut}:${amountIn}`;
    const hit = this.routes.get(key);
    if (hit && Date.now() - hit.t < 8000) return hit.p;
    const url = `https://aggregator-api.kyberswap.com/${chain}/api/v1/routes?tokenIn=${tokenIn}&tokenOut=${tokenOut}&amountIn=${amountIn}`;
    const p = this.limit(async () => {
      const j = await fetchJson<KyberRoute>(url, {
        headers: { "X-Client-Id": process.env.KYBER_CLIENT_ID ?? "depeg-arb-desk" },
      });
      const r = j.data?.routeSummary;
      if (j.code !== 0 || !r) throw new Error(`KyberSwap: ${j.message || "no route"}`);
      const out = Number(r.amountOut) / 10 ** outDecimals;
      if (!(out > 0)) throw new Error("KyberSwap returned a zero quote");
      return { out, gasUsd: Number(r.gasUsd ?? 0) || 0 };
    });
    if (this.routes.size > 500) this.routes.clear();
    this.routes.set(key, { t: Date.now(), p });
    p.catch(() => this.routes.delete(key));
    return p;
  }

  private cfg(m: MarketConfig) {
    const { token, quote } = m.params;
    if (!token || !quote) throw new Error(`Market ${m.id} is missing token or quote address`);
    return { token, quote, dec: Number(m.params.decimals ?? 8), qDec: Number(m.params.quoteDecimals ?? 6) };
  }

  private units(amount: number, decimals: number): bigint {
    // Round at 8 decimals, then pad, so 18-decimal tokens do not overflow a double.
    const d = Math.min(decimals, 8);
    return BigInt(Math.round(amount * 10 ** d)) * 10n ** BigInt(decimals - d);
  }

  /** Spend `usd` of USDC on the token. Returns USDC paid per token, before gas. */
  private async buy(m: MarketConfig, usd: number) {
    const c = this.cfg(m);
    const r = await this.route(m.chain, c.quote, c.token, this.units(usd, c.qDec), c.dec);
    return { price: usd / r.out, tokens: r.out, gasUsd: r.gasUsd };
  }

  /** Sell `tokens` for USDC. Returns USDC received per token, before gas. */
  private async sell(m: MarketConfig, tokens: number) {
    const c = this.cfg(m);
    const r = await this.route(m.chain, c.token, c.quote, this.units(tokens, c.dec), c.qDec);
    return { price: r.out / tokens, usdOut: r.out, gasUsd: r.gasUsd };
  }

  /** Mid = halfway between the $1k buy and $1k sell fill. feeBps = half that spread. */
  async getPrice(_asset: AssetConfig, market: MarketConfig): Promise<PriceRead> {
    const b = await this.buy(market, 1000);
    const s = await this.sell(market, b.tokens);
    const mid = (b.price + s.price) / 2;
    this.mids.set(market.id, mid);
    return {
      mid,
      liquidityUsd: 0, // not available from an aggregator quote; shown as "--"
      feeBps: Math.max(0, Math.round((((b.price - s.price) / mid) * 10_000) / 2)),
    };
  }

  /** Real executable fill for the size, gas included. */
  async getQuote(asset: AssetConfig, market: MarketConfig, sizeUsd: number, side: Side): Promise<QuoteRead> {
    const mid = this.mids.get(market.id) ?? (await this.getPrice(asset, market)).mid;
    let effectivePrice: number;
    let raw: number;
    if (side === "buy") {
      const q = await this.buy(market, sizeUsd);
      raw = q.price;
      effectivePrice = (sizeUsd + q.gasUsd) / q.tokens;
    } else {
      const tokens = sizeUsd / mid;
      const q = await this.sell(market, tokens);
      raw = q.price;
      effectivePrice = (q.usdOut - q.gasUsd) / tokens;
    }
    return { sizeUsd, side, effectivePrice, feeBps: 0, impactBps: (Math.abs(raw - mid) / mid) * 10_000 };
  }

  async getHealth(chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      await fetchJson(`https://aggregator-api.kyberswap.com/${chain}/api/v1/routes?tokenIn=0x0&tokenOut=0x0&amountIn=1`);
      return { ok: true, latencyMs: Date.now() - start, error: null };
    } catch (e) {
      const msg = (e as Error).message;
      // A 4xx for the dummy tokens still proves the API is up and answering.
      const up = /HTTP 4\d\d/.test(msg) && !/HTTP 429/.test(msg);
      return { ok: up, latencyMs: Date.now() - start, error: up ? null : msg };
    }
  }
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
