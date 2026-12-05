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
// Live by default, all on public endpoints with no key: Hyperliquid, KyberSwap, Jupiter,
// Solana stake pools and NAV contracts. Dexscreener and Uniswap v3 are unused stubs.
// Sources not listed in LIVE_SOURCES fall back to the mock adapter.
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

let hlCache: { t: number; p: Promise<Record<string, string>> } | null = null;

/** All Hyperliquid perp mids, shared by every adapter and cached for 5 seconds. */
function hlMids(fresh = false): Promise<Record<string, string>> {
  if (fresh || !hlCache || Date.now() - hlCache.t > 5000) {
    const p = fetchJson<Record<string, string>>("https://api.hyperliquid.xyz/info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "allMids" }),
    });
    hlCache = { t: Date.now(), p };
    p.catch(() => (hlCache = null));
  }
  return hlCache.p;
}

/** USD price of a coin from the Hyperliquid perp mid. */
async function hlMid(coin: string): Promise<number> {
  const v = Number((await hlMids())[coin]);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`Hyperliquid returned no mid for ${coin}`);
  return v;
}

/** Small time-based cache for slow-moving values such as NAV. */
function cached<T>(store: Map<string, { t: number; p: Promise<T> }>, key: string, ttlMs: number, load: () => Promise<T>) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.p;
  const p = load();
  store.set(key, { t: Date.now(), p });
  p.catch(() => store.delete(key));
  return p;
}

/** Reference for wrapped BTC: Hyperliquid BTC perp mid. Public API, no key. LIVE. */
export class HyperliquidAdapter extends LiveAdapter {
  readonly source = "hyperliquid" as const;

  async getReference(asset: AssetConfig): Promise<ReferenceRead> {
    const coin = asset.reference.params.coin ?? "BTC";
    return { value: await hlMid(coin), usdPerUnit: 1, source: `Hyperliquid ${coin} perp mid` };
  }

  async getHealth(_chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      await hlMids(true);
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

const SOL_MINT = "So11111111111111111111111111111111111111112";
const JUP_CORE = [1_000, 10_000, 100_000, 1_000_000];

/**
 * Executable quotes for Solana LSTs from the Jupiter quote API. LIVE.
 * Quotes are taken against SOL (the cleanest measure of the peg) and converted to USD
 * with the Hyperliquid SOL mid, the same SOL price the fair value uses.
 * To stay inside the free rate limit only four sizes are quoted; the rest are interpolated.
 */
export class JupiterAdapter extends LiveAdapter {
  readonly source = "jupiter" as const;
  private limit = limiter(2);
  private routes = new Map<string, { t: number; p: Promise<number> }>();
  private mids = new Map<string, number>();

  /** Raw output amount (base units) for a swap. */
  private quote(inputMint: string, outputMint: string, amount: bigint): Promise<number> {
    const key = process.env.JUPITER_API_KEY;
    const base = key ? "https://api.jup.ag" : "https://lite-api.jup.ag";
    const url = `${base}/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=50`;
    return cached(this.routes, url, 20_000, () =>
      this.limit(async () => {
        const j = await fetchJson<{ outAmount?: string; error?: string }>(url, {
          headers: key ? { "x-api-key": key } : {},
        });
        const out = Number(j.outAmount);
        if (!(out > 0)) throw new Error(`Jupiter: ${j.error ?? "no route"}`);
        return out;
      }),
    );
  }

  private mint(m: MarketConfig): string {
    if (!m.params.mint) throw new Error(`Market ${m.id} is missing a mint`);
    return m.params.mint;
  }

  /** USD paid per LST when spending `usd`. */
  private async buy(m: MarketConfig, usd: number) {
    const solUsd = await hlMid("SOL");
    const out = (await this.quote(SOL_MINT, this.mint(m), BigInt(Math.round((usd / solUsd) * 1e9)))) / 1e9;
    return { price: usd / out, tokens: out };
  }

  /** USD received per LST when selling `tokens`. */
  private async sell(m: MarketConfig, tokens: number) {
    const solUsd = await hlMid("SOL");
    const sol = (await this.quote(this.mint(m), SOL_MINT, BigInt(Math.round(tokens * 1e9)))) / 1e9;
    return (sol * solUsd) / tokens;
  }

  async getPrice(_asset: AssetConfig, market: MarketConfig): Promise<PriceRead> {
    const b = await this.buy(market, 1000);
    const s = await this.sell(market, b.tokens);
    const mid = (b.price + s) / 2;
    this.mids.set(market.id, mid);
    return { mid, liquidityUsd: 0, feeBps: Math.max(0, Math.round((((b.price - s) / mid) * 10_000) / 2)) };
  }

  private async fill(m: MarketConfig, sizeUsd: number, side: Side, mid: number): Promise<number> {
    return side === "buy" ? (await this.buy(m, sizeUsd)).price : this.sell(m, sizeUsd / mid);
  }

  async getQuote(asset: AssetConfig, market: MarketConfig, sizeUsd: number, side: Side): Promise<QuoteRead> {
    const mid = this.mids.get(market.id) ?? (await this.getPrice(asset, market)).mid;
    let effectivePrice: number;
    if (JUP_CORE.includes(sizeUsd)) {
      effectivePrice = await this.fill(market, sizeUsd, side, mid);
    } else {
      // Interpolate between the two neighbouring quoted sizes.
      const hiIdx = Math.max(1, JUP_CORE.findIndex((c) => c > sizeUsd) === -1 ? JUP_CORE.length - 1 : JUP_CORE.findIndex((c) => c > sizeUsd));
      const lo = JUP_CORE[hiIdx - 1];
      const hi = JUP_CORE[hiIdx];
      const [pLo, pHi] = await Promise.all([this.fill(market, lo, side, mid), this.fill(market, hi, side, mid)]);
      effectivePrice = pLo + ((sizeUsd - lo) / (hi - lo)) * (pHi - pLo);
    }
    return { sizeUsd, side, effectivePrice, feeBps: 0, impactBps: (Math.abs(effectivePrice - mid) / mid) * 10_000 };
  }

  async getHealth(_chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      await this.quote(SOL_MINT, "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", BigInt(1e9 + (Date.now() % 1000)));
      return { ok: true, latencyMs: Date.now() - start, error: null };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - start, error: (e as Error).message };
    }
  }
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}

/**
 * Fair value for Solana LSTs: the stake pool's own exchange rate (NAV in SOL), times the
 * Hyperliquid SOL mid to express it in USD. LIVE.
 *   layout "spl":      reads the stake pool account on-chain. NAV = total_lamports / pool_token_supply.
 *   layout "marinade": Marinade's published mSOL price in SOL.
 */
export class SolanaStakePoolAdapter extends LiveAdapter {
  readonly source = "solana-stake-pool" as const;
  private navs = new Map<string, { t: number; p: Promise<number> }>();

  private rpc(): string {
    return process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  }

  private async splNav(pool: string, mint: string): Promise<number> {
    const j = await fetchJson<{ result?: { value?: { data?: [string, string] } }; error?: { message: string } }>(
      this.rpc(),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [pool, { encoding: "base64" }] }),
      },
    );
    const b64 = j.result?.value?.data?.[0];
    if (!b64) throw new Error(`Solana RPC: ${j.error?.message ?? "stake pool account not found"}`);
    const buf = Buffer.from(b64, "base64");
    if (buf.length < 274) throw new Error("Stake pool account is too short");
    // SPL StakePool layout: pool_mint at byte 162, total_lamports at 258, pool_token_supply at 266.
    // Checking the mint proves both the pool address and the layout are right before trusting the numbers.
    const poolMint = base58(buf.subarray(162, 194));
    if (poolMint !== mint) throw new Error(`Stake pool mint mismatch: account says ${poolMint}`);
    const total = Number(buf.readBigUInt64LE(258));
    const supply = Number(buf.readBigUInt64LE(266));
    if (!(supply > 0)) throw new Error("Stake pool reports zero supply");
    return total / supply;
  }

  private async marinadeNav(): Promise<number> {
    const res = await fetch("https://api.marinade.finance/msol/price_sol", {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from api.marinade.finance`);
    const v = Number(await res.text());
    if (!(v > 1)) throw new Error("Marinade returned an invalid mSOL price");
    return v;
  }

  async getReference(asset: AssetConfig): Promise<ReferenceRead> {
    const { layout = "spl", stakePool, mint } = asset.reference.params;
    // NAV only moves once per epoch (about two days), so five minutes of caching is safe.
    const nav = await cached(this.navs, asset.id, 5 * 60_000, () =>
      layout === "marinade" ? this.marinadeNav() : this.splNav(stakePool, mint),
    );
    const solUsd = await hlMid("SOL");
    return {
      value: nav * solUsd,
      usdPerUnit: 1,
      source: `Stake-pool rate ${nav.toFixed(6)} SOL x Hyperliquid SOL $${solUsd.toFixed(2)}`,
    };
  }

  async getHealth(_chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      await fetchJson(this.rpc(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      });
      return { ok: true, latencyMs: Date.now() - start, error: null };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - start, error: (e as Error).message };
    }
  }
}

const PUBLIC_EVM_RPC: Record<string, string> = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  base: "https://base-rpc.publicnode.com",
  arbitrum: "https://arbitrum-one-rpc.publicnode.com",
};

/**
 * Fair value for NAV-backed tokens: one read-only contract call. LIVE.
 * params: contract, method, decimals (share decimals), assetDecimals (underlying decimals).
 *   method "convertToAssets": ERC-4626, value of one whole share in the underlying.
 *   any other method: set params.selector to its 4-byte selector (no arguments), e.g. backingPerToken().
 * The underlying is treated as 1 USD.
 */
export class NavContractAdapter extends LiveAdapter {
  readonly source = "nav-contract" as const;
  private navs = new Map<string, { t: number; p: Promise<number> }>();

  private rpc(chain: string): string {
    const url = process.env[`${chain === "ethereum" ? "ETH" : chain.toUpperCase()}_RPC_URL`] || PUBLIC_EVM_RPC[chain];
    if (!url) throw new Error(`No RPC URL for ${chain}`);
    return url;
  }

  private async call(chain: string, to: string, data: string): Promise<bigint> {
    const j = await fetchJson<{ result?: string; error?: { message: string } }>(this.rpc(chain), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    });
    if (!j.result || j.result === "0x") throw new Error(`eth_call failed: ${j.error?.message ?? "empty result"}`);
    return BigInt(j.result);
  }

  async getReference(asset: AssetConfig): Promise<ReferenceRead> {
    const { contract, method, selector, decimals = "18", assetDecimals = "18" } = asset.reference.params;
    const data =
      method === "convertToAssets"
        ? "0x07a2d13a" + (10n ** BigInt(decimals)).toString(16).padStart(64, "0")
        : selector;
    if (!contract || !data) throw new Error(`${asset.id}: set contract and method (or selector) in config`);
    const value = await cached(this.navs, asset.id, 60_000, async () => {
      const raw = await this.call(asset.reference.chain, contract, data);
      return Number(raw) / 10 ** Number(assetDecimals);
    });
    return { value, usdPerUnit: 1, source: asset.reference.label };
  }

  async getHealth(chain: string): Promise<HealthProbe> {
    const start = Date.now();
    try {
      await fetchJson(this.rpc(chain), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      });
      return { ok: true, latencyMs: Date.now() - start, error: null };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - start, error: (e as Error).message };
    }
  }
}
