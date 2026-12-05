import type { AlertRule, AssetConfig, MarketConfig, ReferenceConfig, SourceId, VenueLink } from "../types";

// ---------------------------------------------------------------------------
// ASSET CONFIG. To add an asset, add one entry to ASSETS below. No other code
// changes are needed: the board, detail page, alerts and feed health all read
// from this list.
//
// Wrapped BTC markets are LIVE: fair value from Hyperliquid, quotes from KyberSwap.
// Solana LSTs and the two NAV examples still run on the mock adapter.
// VERIFY every address against the issuer's own docs before trading.
// ---------------------------------------------------------------------------

const HL: VenueLink = { label: "Hyperliquid", url: "https://app.hyperliquid.xyz/trade/BTC" };
const dexs = (chain: string, address: string): VenueLink => ({
  label: "Dexscreener",
  url: `https://dexscreener.com/${chain}/${address}`,
});
const dexsSearch = (q: string): VenueLink => ({
  label: "Dexscreener",
  url: `https://dexscreener.com/search?q=${encodeURIComponent(q)}`,
});
const jup = (mint: string): VenueLink => ({ label: "Jupiter", url: `https://jup.ag/swap/SOL-${mint}` });

const HL_BTC: ReferenceConfig = {
  source: "hyperliquid",
  chain: "hyperliquid",
  params: { coin: "BTC" },
  label: "Hyperliquid BTC perp mid",
};

const BTC_ALERT: AlertRule = {
  firePct: 0.3,
  rearmPct: 0.1,
  confirmReads: 2,
  sizeUsd: 10_000,
  direction: "both",
  inApp: true,
  pushoverPriority: 0,
};
const LST_ALERT: AlertRule = { ...BTC_ALERT, firePct: 0.25, rearmPct: 0.1 };
const NAV_ALERT: AlertRule = { ...BTC_ALERT, firePct: 0.5, rearmPct: 0.2 };

function evmMarket(
  symbol: string,
  chain: string,
  venue: string,
  source: SourceId,
  token: string | null,
): MarketConfig {
  return {
    id: `${symbol}-${chain}`,
    source,
    chain,
    venue,
    params: { token: token ?? "TODO_TOKEN_ADDRESS", pool: "TODO_POOL_ADDRESS" },
    links: [token ? dexs(chain, token) : dexsSearch(symbol), HL],
  };
}

// USDC per chain, used as the quote token for live KyberSwap quotes.
const USDC: Record<string, string> = {
  arc: "0x3600000000000000000000000000000000000000",
  ethereum: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  base: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  arbitrum: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
};

/** A wrapped-BTC market priced with live KyberSwap aggregator quotes against USDC. */
function btcMarket(symbol: string, chain: string, token: string, decimals = 8): MarketConfig {
  return {
    id: `${symbol}-${chain}`,
    source: "kyberswap",
    chain,
    venue: "KyberSwap best route",
    params: { token, decimals: String(decimals), quote: USDC[chain], quoteDecimals: "6" },
    links: [{ label: "KyberSwap", url: `https://kyberswap.com/swap/${chain}/${USDC[chain]}-to-${token}` }, HL],
  };
}

function btcWrapper(
  symbol: string,
  name: string,
  markets: MarketConfig[],
  route: AssetConfig["route"],
): AssetConfig {
  return {
    id: symbol,
    symbol,
    name,
    kind: "wrapped-btc",
    quoteUnit: "USD",
    reference: HL_BTC,
    markets,
    route,
    alertDefaults: BTC_ALERT,
  };
}

function solanaLst(
  symbol: string,
  name: string,
  mint: string,
  stakePool: string,
  source: SourceId = "jupiter",
): AssetConfig {
  return {
    id: symbol,
    symbol,
    name,
    kind: "solana-lst",
    quoteUnit: "SOL",
    reference: {
      source: "solana-stake-pool",
      chain: "solana",
      params: { stakePool, mint },
      label: "Stake-pool exchange rate (NAV in SOL)",
    },
    markets: [
      {
        id: `${symbol}-solana`,
        source,
        chain: "solana",
        venue: source === "jupiter" ? "Jupiter route" : "Top pool",
        params: { mint },
        links: [jup(mint), dexs("solana", mint)],
      },
    ],
    route: {
      discount: `Buy ${symbol} with SOL on Jupiter below NAV, then unstake through the stake pool to receive SOL at the pool exchange rate. A delayed unstake waits for the epoch boundary (up to about two days), so the trade earns the gap minus any withdrawal fee. You hold SOL exposure the whole time unless you hedge it.`,
      premium: `Stake SOL with the pool to mint ${symbol} at NAV, then sell ${symbol} for SOL on Jupiter above NAV. Check the pool's deposit fee and that the premium survives it at your size.`,
    },
    alertDefaults: LST_ALERT,
  };
}

const BTC_ROUTE = (symbol: string, redeem: string): AssetConfig["route"] => ({
  discount: `Buy ${symbol} on the venue showing the discount, redeem it for BTC ${redeem}, and short the BTC perp on Hyperliquid for the same size so BTC price moves do not matter while you wait. Close the short when the redemption settles. Confirm redemption access, fees and settlement time first.`,
  premium: `Mint ${symbol} ${redeem}, sell it on the venue showing the premium, and hold a long BTC perp on Hyperliquid against the mint leg until it settles. Only works if you have direct mint access.`,
});

export const ASSETS: AssetConfig[] = [
  btcWrapper(
    "cirBTC",
    "Circle wrapped BTC",
    [
      // Addresses from Circle's and Arc's own docs.
      btcMarket("cirBTC", "arc", "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0"),
      btcMarket("cirBTC", "ethereum", "0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E"),
    ],
    {
      discount:
        "Buy cirBTC on the cheaper chain (usually Arc), redeem via Circle, and sell the BTC perp on Hyperliquid for the same size while the redemption settles. If Ethereum is richer than Arc, bridging and selling there is the faster exit. Confirm Circle redemption access, fees and timing first.",
      premium:
        "Mint cirBTC via Circle, sell it on the chain showing the premium, and hold a long BTC perp on Hyperliquid against the mint leg until it settles. Only works with direct Circle mint access.",
    },
  ),
  btcWrapper(
    "cbBTC",
    "Coinbase wrapped BTC",
    [
      btcMarket("cbBTC", "base", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf"),
      btcMarket("cbBTC", "ethereum", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf"),
    ],
    BTC_ROUTE("cbBTC", "through Coinbase"),
  ),
  // The addresses below were written from memory. The poller rejects any market whose
  // price is more than 25% away from BTC, which catches a wrong token or wrong decimals.
  btcWrapper(
    "WBTC",
    "Wrapped Bitcoin",
    [btcMarket("WBTC", "ethereum", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599")],
    BTC_ROUTE("WBTC", "through a WBTC merchant"),
  ),
  btcWrapper(
    "tBTC",
    "Threshold tBTC",
    [
      btcMarket("tBTC", "arbitrum", "0x6c84a8f1c29108F47a79964b5Fe888D4f4D0dE40", 18),
      btcMarket("tBTC", "ethereum", "0x18084fbA666a33d37592fA2633fD49a74DD93a88", 18),
    ],
    BTC_ROUTE("tBTC", "through the Threshold bridge"),
  ),
  btcWrapper(
    "LBTC",
    "Lombard staked BTC",
    [btcMarket("LBTC", "ethereum", "0x8236a87084f8B84306f72007F36F2618A5634494")],
    BTC_ROUTE("LBTC", "through Lombard (unstaking has a queue)"),
  ),

  solanaLst(
    "jitoSOL",
    "Jito staked SOL",
    "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
    "TODO_JITO_STAKE_POOL_ACCOUNT",
  ),
  solanaLst(
    "mSOL",
    "Marinade staked SOL",
    "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So",
    "TODO_MARINADE_STATE_ACCOUNT",
  ),
  solanaLst(
    "INF",
    "Sanctum Infinity",
    "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm",
    "TODO_SANCTUM_INFINITY_POOL_ACCOUNT",
    "dexscreener",
  ),
  solanaLst(
    "JupSOL",
    "Jupiter staked SOL",
    "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v",
    "TODO_JUPSOL_STAKE_POOL_ACCOUNT",
  ),

  // Two placeholder NAV-backed tokens. Replace with real contracts.
  {
    id: "exTBILL",
    symbol: "exTBILL",
    name: "Example treasury-backed token",
    kind: "nav-token",
    quoteUnit: "USD",
    reference: {
      source: "nav-contract",
      chain: "ethereum",
      params: { contract: "TODO_CONTRACT", method: "backingPerToken", decimals: "18" },
      label: "On-chain NAV via backingPerToken()",
    },
    markets: [evmMarket("exTBILL", "ethereum", "Uniswap v3", "uniswap-v3", null)],
    route: {
      discount:
        "Buy the token on the DEX below NAV and redeem it with the issuer at backingPerToken(). Check redemption windows, minimums and whitelist rules, since those are usually why the discount exists.",
      premium:
        "Mint with the issuer at NAV and sell on the DEX above NAV. Requires direct mint access and enough pool depth to exit at your size.",
    },
    alertDefaults: NAV_ALERT,
  },
  {
    id: "exVAULT",
    symbol: "exVAULT",
    name: "Example ERC-4626 vault share",
    kind: "nav-token",
    quoteUnit: "USD",
    reference: {
      source: "nav-contract",
      chain: "base",
      params: { contract: "TODO_VAULT", method: "convertToAssets", decimals: "18" },
      label: "ERC-4626 convertToAssets(1 share)",
    },
    markets: [evmMarket("exVAULT", "base", "Top pool", "dexscreener", null)],
    route: {
      discount:
        "Buy vault shares on the DEX below NAV and call redeem() on the vault to receive the underlying at convertToAssets(). Check maxRedeem() and any withdrawal queue before sizing.",
      premium:
        "Deposit the underlying into the vault to mint shares at NAV, then sell the shares on the DEX above NAV. Check maxDeposit() and any deposit fee.",
    },
    alertDefaults: NAV_ALERT,
  },
];

export const ASSET_BY_ID: Record<string, AssetConfig> = Object.fromEntries(ASSETS.map((a) => [a.id, a]));

export const KIND_LABEL: Record<AssetConfig["kind"], string> = {
  "wrapped-btc": "Wrapped BTC",
  "solana-lst": "Solana LST",
  "nav-token": "NAV token",
};

export const TRADE_PRESETS = [1_000, 10_000, 50_000, 100_000];
