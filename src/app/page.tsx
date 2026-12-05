"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Sparkline } from "@/components/Sparkline";
import { FeedBadge, Flash, PhaseBadge, Seg, TONE_TEXT, cn } from "@/components/ui";
import { ASSETS, ASSET_BY_ID, KIND_LABEL } from "@/lib/config/assets";
import { viewOf, type MarketView } from "@/lib/engine/compute";
import { EMPTY, fmtAgo, fmtPct, fmtPrice, fmtUsdCompact, fmtUsdSigned } from "@/lib/format";
import { useDesk } from "@/lib/store";
import type { AssetKind, MarketSnapshot } from "@/lib/types";

type SortKey = "edge" | "gap" | "net" | "liq" | "max" | "asset";
type Row = { m: MarketSnapshot; v: MarketView };

const CHAINS = [...new Set(ASSETS.flatMap((a) => a.markets.map((m) => m.chain)))];

const sortValue = (r: Row, k: SortKey): number | string => {
  if (k === "asset") return r.m.symbol;
  if (!r.m.hasData) return -Infinity;
  if (k === "edge") return r.v.edgePct ?? -Infinity;
  if (k === "gap") return Math.abs(r.m.gapSpotPct);
  if (k === "net") return r.v.netUsd ?? -Infinity;
  if (k === "liq") return r.m.liquidityUsd;
  return r.m.maxSizeUsd;
};

/** "BUY 0.42%" while a gap survives costs, plain grey figure once costs exceed it. */
const netLabel = (m: MarketSnapshot, v: MarketView) =>
  v.edgePct == null
    ? EMPTY
    : v.edgePct > 0
      ? `${m.side === "buy" ? "BUY" : "SELL"} ${v.edgePct.toFixed(2)}%`
      : `${v.edgePct.toFixed(2)}%`;

export default function BoardPage() {
  const d = useDesk();
  const [kind, setKind] = useState<AssetKind | "all">("all");
  const [chain, setChain] = useState("all");
  const [minLiq, setMinLiq] = useState(0);
  const [dir, setDir] = useState<"all" | "buy" | "sell">("all");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "edge", desc: true });

  const rows = useMemo(() => {
    const all: Row[] = (d.snap?.markets ?? []).map((m) => ({ m, v: viewOf(m, d.tradeSize, d.ruleFor(m.assetId)) }));
    return all
      .filter((r) => kind === "all" || r.m.kind === kind)
      .filter((r) => chain === "all" || r.m.chain === chain)
      .filter((r) => !minLiq || !r.m.hasData || r.m.liquidityUsd >= minLiq)
      .filter((r) => dir === "all" || !r.m.hasData || r.m.side === dir)
      .sort((a, b) => {
        const x = sortValue(a, sort.key);
        const y = sortValue(b, sort.key);
        const c = typeof x === "string" ? x.localeCompare(y as string) : x - (y as number);
        return sort.desc ? -c : c;
      });
  }, [d, kind, chain, minLiq, dir, sort]);

  const th = (key: SortKey, label: string, cls = "text-right") => (
    <th className={cn("px-2 py-1.5 font-normal", cls)}>
      <button
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "asset" }))}
        className={cn("uppercase tracking-wider hover:text-ink", sort.key === key && "text-ink")}
      >
        {label}
        {sort.key === key ? (sort.desc ? " v" : " ^") : ""}
      </button>
    </th>
  );
  const size = fmtUsdCompact(d.tradeSize);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Seg
          value={kind}
          onChange={setKind}
          options={[
            { v: "all", label: "All" },
            ...(Object.keys(KIND_LABEL) as AssetKind[]).map((k) => ({ v: k, label: KIND_LABEL[k] })),
          ]}
        />
        <Seg
          value={dir}
          onChange={setDir}
          options={[
            { v: "all", label: "Both" },
            { v: "buy", label: "Discount" },
            { v: "sell", label: "Premium" },
          ]}
        />
        <label className="flex items-center gap-1.5 text-[11px] text-mute">
          Chain
          <select value={chain} onChange={(e) => setChain(e.target.value)}>
            <option value="all">all</option>
            {CHAINS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-mute">
          Min liquidity
          <select value={minLiq} onChange={(e) => setMinLiq(Number(e.target.value))}>
            {[0, 1e6, 5e6, 2e7, 5e7].map((v) => (
              <option key={v} value={v}>
                {v ? fmtUsdCompact(v) : "any"}
              </option>
            ))}
          </select>
        </label>
        <span className="ml-auto text-[11px] text-mute">
          {rows.length} markets, ranked by gap after costs at {size}
        </span>
      </div>

      {!d.snap && <div className="border border-line bg-panel p-6 text-center text-mute">Reading feeds...</div>}

      {/* Laptop: dense table */}
      {d.snap && (
        <div className="hidden overflow-x-auto border border-line bg-panel lg:block">
          <table className="w-full min-w-[1230px] table-fixed text-[12px]">
            <colgroup>
              <col className="w-[150px]" />
              <col className="w-[104px]" />
              <col className="w-[104px]" />
              <col className="w-[104px]" />
              <col className="w-[72px]" />
              <col className="w-[100px]" />
              <col className="w-[86px]" />
              <col className="w-[80px]" />
              <col className="w-[66px]" />
              <col className="w-[72px]" />
              <col className="w-[108px]" />
              <col className="w-[98px]" />
              <col className="w-[92px]" />
              <col className="w-[124px]" />
            </colgroup>
            <thead className="border-b border-line text-[10px] text-mute">
              <tr>
                {th("asset", "Asset", "text-left")}
                <th className="px-2 font-normal uppercase tracking-wider text-right">Spot mid</th>
                <th className="px-2 font-normal uppercase tracking-wider text-right">Fill @{size}</th>
                <th className="px-2 font-normal uppercase tracking-wider text-right">Fair value</th>
                {th("gap", "Gap")}
                {th("edge", `Net @${size}`)}
                <th className="px-2 font-normal uppercase tracking-wider text-right">Gap $/tok</th>
                {th("net", "Net $")}
                {th("liq", "Liq")}
                {th("max", "Max size")}
                <th className="px-2 font-normal uppercase tracking-wider text-left">24h gap</th>
                <th className="px-2 font-normal uppercase tracking-wider text-left">Alert</th>
                <th className="px-2 font-normal uppercase tracking-wider text-left">Feed</th>
                <th className="px-2 font-normal uppercase tracking-wider text-right">Venue</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ m, v }) => {
                const rule = d.ruleFor(m.assetId);
                const link = ASSET_BY_ID[m.assetId].markets.find((x) => x.id === m.marketId)?.links[0];
                const tone = TONE_TEXT[v.tone];
                return (
                  <tr
                    key={m.marketId}
                    className={cn(
                      "h-9 border-b border-line/60 last:border-0 hover:bg-line/40",
                      v.dim && "[&>td:not(.keep)]:opacity-45",
                    )}
                  >
                    <td className="truncate px-2">
                      <Link href={`/asset/${m.assetId}`} className="font-semibold text-ink hover:underline">
                        {m.symbol}
                      </Link>
                      <span className="ml-1.5 text-[10px] text-mute">{m.chain}</span>
                      {m.mock && <span className="ml-1.5 text-[9px] tracking-wider text-mute">MOCK</span>}
                    </td>
                    <td className="px-2 text-right">
                      <Flash v={m.spotMid}>{m.hasData ? fmtPrice(m.spotMid, m.quoteUnit) : EMPTY}</Flash>
                    </td>
                    <td className="px-2 text-right">
                      <Flash v={v.effectivePrice}>{fmtPrice(v.effectivePrice, m.quoteUnit)}</Flash>
                    </td>
                    <td className="px-2 text-right text-mute" title={m.referenceSource}>
                      <Flash v={m.reference}>{m.hasData ? fmtPrice(m.reference, m.quoteUnit) : EMPTY}</Flash>
                    </td>
                    <td className={cn("px-2 text-right", tone)}>
                      <Flash v={m.gapSpotPct}>{m.hasData ? fmtPct(m.gapSpotPct) : EMPTY}</Flash>
                    </td>
                    <td className={cn("whitespace-nowrap px-2 text-right font-semibold", tone)}>
                      <Flash v={v.edgePct}>
                        {netLabel(m, v)}
                      </Flash>
                    </td>
                    <td className={cn("px-2 text-right", tone)}>{m.hasData ? fmtUsdSigned(m.gapUsd) : EMPTY}</td>
                    <td className={cn("px-2 text-right", tone)}>{fmtUsdSigned(v.netUsd, 0)}</td>
                    <td className="px-2 text-right">{m.hasData && m.liquidityUsd ? fmtUsdCompact(m.liquidityUsd) : EMPTY}</td>
                    <td className="px-2 text-right">
                      {m.hasData ? `${m.maxSizeCapped ? ">" : ""}${fmtUsdCompact(m.maxSizeUsd)}` : EMPTY}
                    </td>
                    <td className="px-2">
                      <Sparkline data={d.sparks[m.marketId]} tone={v.tone} />
                    </td>
                    <td className="px-2">
                      <PhaseBadge state={d.phases[m.marketId]} rule={rule} side={m.side} />
                    </td>
                    <td className="keep px-2" title={m.error ?? `Last OK ${fmtAgo(m.lastOkTs, d.now)}`}>
                      <FeedBadge status={m.feedStatus} />
                      <span className="ml-1 text-[10px] text-mute">{fmtAgo(m.lastOkTs, d.now).replace(" ago", "")}</span>
                    </td>
                    <td className="px-2 text-right">
                      {link && (
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                          className="whitespace-nowrap border border-line px-1.5 py-0.5 text-[11px] text-ink hover:bg-line"
                        >
                          {link.label} &gt;
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Phone: cards */}
      <div className="grid gap-2 sm:grid-cols-2 lg:hidden">
        {rows.map(({ m, v }) => {
          const link = ASSET_BY_ID[m.assetId].markets.find((x) => x.id === m.marketId)?.links[0];
          const tone = TONE_TEXT[v.tone];
          return (
            <div key={m.marketId} className={cn("border border-line bg-panel p-2.5", v.dim && "opacity-60")}>
              <div className="flex items-start justify-between gap-2">
                <Link href={`/asset/${m.assetId}`} className="min-w-0">
                  <div className="text-[14px] font-semibold text-ink">
                    {m.symbol} <span className="text-[11px] font-normal text-mute">{m.chain}</span>
                  </div>
                  <div className="truncate text-[10px] text-mute">
                    {m.venue}
                    {m.mock && " (MOCK DATA)"}
                  </div>
                </Link>
                <div className={cn("text-right", tone)}>
                  <div className="text-[16px] font-semibold leading-tight">
                    <Flash v={v.edgePct}>
                      {netLabel(m, v)}
                    </Flash>
                  </div>
                  <div className="text-[10px]">
                    net @{size}, spot gap {m.hasData ? fmtPct(m.gapSpotPct) : EMPTY}
                  </div>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1 text-[11px]">
                <Cell k="Spot" v={m.hasData ? fmtPrice(m.spotMid, m.quoteUnit) : EMPTY} />
                <Cell k={`Fill @${size}`} v={fmtPrice(v.effectivePrice, m.quoteUnit)} />
                <Cell k="Fair value" v={m.hasData ? fmtPrice(m.reference, m.quoteUnit) : EMPTY} />
                <Cell k="Net $" v={fmtUsdSigned(v.netUsd, 0)} cls={tone} />
                <Cell k="Liquidity" v={m.hasData && m.liquidityUsd ? fmtUsdCompact(m.liquidityUsd) : EMPTY} />
                <Cell
                  k="Max size"
                  v={m.hasData ? `${m.maxSizeCapped ? ">" : ""}${fmtUsdCompact(m.maxSizeUsd)}` : EMPTY}
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <Sparkline data={d.sparks[m.marketId]} tone={v.tone} width={84} height={22} />
                <div className="flex items-center gap-1.5">
                  <PhaseBadge state={d.phases[m.marketId]} rule={d.ruleFor(m.assetId)} side={m.side} />
                  <FeedBadge status={m.feedStatus} />
                  {link && (
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className="border border-line px-2 py-1 text-[11px] text-ink"
                    >
                      Open &gt;
                    </a>
                  )}
                </div>
              </div>
              {m.error && <div className="mt-1.5 text-[10px] text-bad">{m.error}</div>}
            </div>
          );
        })}
      </div>

      <p className="text-[10px] leading-relaxed text-mute">
        Gap = spot mid vs fair value. Net = gap left after fees, price impact and swap gas at the selected size,
        before redemption, bridge and hedge costs. Rows tagged MOCK are example data, not real prices. Max size = largest trade whose average fill still beats fair value.
        Read-only: this desk never touches a wallet. Dimmed rows show last known numbers from a broken feed.
      </p>
    </div>
  );
}

function Cell({ k, v, cls }: { k: string; v: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[9px] uppercase tracking-wider text-mute">{k}</div>
      <div className={cn("truncate", cls)}>{v}</div>
    </div>
  );
}
