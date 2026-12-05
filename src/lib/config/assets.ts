import type { AlertRule, AssetConfig, MarketConfig, ReferenceConfig, VenueLink } from "../types";

// ---------------------------------------------------------------------------
// ASSET CONFIG. To add an asset, add one entry to ASSETS below. No other code
// changes are needed: the board, detail page, alerts and feed health all read
// from this list.
//
// Every market is LIVE and priced in USD:
//   wrapped BTC   fair value Hyperliquid BTC mid, quotes KyberSwap
//   Solana LSTs   fair value on-chain stake-pool rate x Hyperliquid SOL mid, quotes Jupiter
//   NAV tokens    fair value on-chain contract call, quotes KyberSwap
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
  layout: "spl" | "marinade",
  stakePool: string,
): AssetConfig {
  return {
    id: symbol,
    symbol,
    name,
    kind: "solana-lst",
    quoteUnit: "USD",
    reference: {
      source: "solana-stake-pool",
      chain: "solana",
      params: { layout, stakePool, mint },
      label: "Stake-pool exchange rate (NAV in SOL) x Hyperliquid SOL mid",
    },
    markets: [
      {
        id: `${symbol}-solana`,
        source: "jupiter",
        chain: "solana",
        venue: "Jupiter best route",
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
    "spl",
    "Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb",
  ),
  solanaLst("mSOL", "Marinade staked SOL", "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", "marinade", ""),
  solanaLst(
    "JupSOL",
    "Jupiter staked SOL",
    "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v",
    "spl",
    "8VpRhuxa7sUUepdY3kQiTmX9rS5vx4WgaXiAnXq4KCtr",
  ),
  // INF (Sanctum Infinity) is left out: no keyless, trustworthy NAV source was found.
  // Sanctum's public sol-value endpoint returned a stale jitoSOL rate when checked.

  // NAV-backed token: a real ERC-4626 vault. Fair value is convertToAssets(1 share) on-chain.
  // To add a backingPerToken() style token, copy this entry and set method plus selector.
  {
    id: "sUSDS",
    symbol: "sUSDS",
    name: "Sky Savings USDS (ERC-4626)",
    kind: "nav-token",
    quoteUnit: "USD",
    reference: {
      source: "nav-contract",
      chain: "ethereum",
      params: {
        contract: "0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD",
        method: "convertToAssets",
        decimals: "18",
        assetDecimals: "18",
      },
      label: "On-chain convertToAssets(1 sUSDS), USDS taken as $1",
    },
    markets: [btcMarket("sUSDS", "ethereum", "0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD", 18)],
    route: {
      discount:
        "Buy sUSDS on the DEX below NAV and redeem it in the vault for USDS at convertToAssets(), then swap USDS to USDC if needed. The gap shown includes any USDS to USDC difference, so check that leg before sizing.",
      premium:
        "Deposit USDS into the vault to mint sUSDS at NAV, then sell sUSDS on the DEX above NAV. The vault has no deposit fee, so the premium is rarely more than swap costs.",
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
