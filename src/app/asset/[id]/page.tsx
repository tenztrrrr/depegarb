"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DepthChart, GapChart, SeriesLegend } from "@/components/charts";
import { FeedBadge, Flash, MockBadge, Panel, PhaseBadge, Seg, TONE_TEXT, cn } from "@/components/ui";
import { ASSET_BY_ID, KIND_LABEL } from "@/lib/config/assets";
import { viewOf } from "@/lib/engine/compute";
import {
  EMPTY,
  fmtAgo,
  fmtDateTime,
  fmtDuration,
  fmtPct,
  fmtPrice,
  fmtUsdCompact,
  fmtUsdSigned,
} from "@/lib/format";
import { useDesk } from "@/lib/store";
import type { DepegEvent, HistoryRow, RangeKey } from "@/lib/types";

export default function AssetPage() {
  const { id } = useParams<{ id: string }>();
  const asset = ASSET_BY_ID[decodeURIComponent(id)];
  const d = useDesk();
  const [range, setRange] = useState<RangeKey>("24h");
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [events, setEvents] = useState<DepegEvent[] | null>(null);
  const rule = asset ? d.ruleFor(asset.id) : null;
  const fire = rule?.firePct;
  const rearm = rule?.rearmPct;

  useEffect(() => {
    if (!asset) return;
    let alive = true;
    const load = () =>
      fetch(`/api/history?asset=${asset.id}&range=${range}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => alive && setRows(j.rows ?? []))
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [asset, range]);

  useEffect(() => {
    if (!asset) return;
    let alive = true;
    fetch(`/api/events?asset=${asset.id}&fire=${fire}&rearm=${rearm}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => alive && setEvents(j.events ?? []))
      .catch(() => alive && setEvents([]));
    return () => {
      alive = false;
    };
  }, [asset, fire, rearm]);

  if (!asset || !rule) {
    return (
      <div className="border border-line bg-panel p-6 text-mute">
        Unknown asset. <Link href="/" className="text-ink underline">Back to board</Link>
      </div>
    );
  }

  const snaps = (d.snap?.markets ?? []).filter((m) => m.assetId === asset.id);
  const withData = snaps.filter((s) => s.hasData);
  const ref = withData[0];
  const size = fmtUsdCompact(d.tradeSize);
  const cheapest = withData.length > 1 ? withData.reduce((a, b) => (a.spotMid < b.spotMid ? a : b)) : null;
  const richest = withData.length > 1 ? withData.reduce((a, b) => (a.spotMid > b.spotMid ? a : b)) : null;
  const dominant = withData.length
    ? withData.reduce((a, b) => (Math.abs(a.gapSpotPct) > Math.abs(b.gapSpotPct) ? a : b)).side
    : "buy";
  const marketName = (mid: string) => {
    const m = asset.markets.find((x) => x.id === mid);
    return m ? `${m.chain} / ${m.venue}` : mid;
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link href="/" className="text-[11px] text-mute hover:text-ink">
          &lt; Board
        </Link>
        <h1 className="text-[18px] font-semibold text-ink">{asset.symbol}</h1>
        <span className="text-mute">{asset.name}</span>
        <span className="border border-line px-1.5 py-px text-[10px] uppercase tracking-wider text-mute">
          {KIND_LABEL[asset.kind]}
        </span>
        {snaps.some((s) => s.mock) && <MockBadge />}
        <Link href="/alerts" className="ml-auto text-[11px] text-mute hover:text-ink">
          Fire {rule.firePct.toFixed(2)}% / re-arm {rule.rearmPct.toFixed(2)}% / {rule.confirmReads} reads &gt;
        </Link>
      </div>

      {/* Per-chain breakdown, side by side with fair value */}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <div className="border border-line bg-panel p-3">
          <div className="text-[10px] uppercase tracking-widest text-mute">Fair value</div>
          <div className="mt-1 text-[20px] font-semibold text-ink">
            <Flash v={ref?.reference}>{ref ? fmtPrice(ref.reference, asset.quoteUnit) : EMPTY}</Flash>
          </div>
          <div className="mt-1 text-[11px] text-mute">{asset.reference.label}</div>
          <div className="mt-1 text-[10px] text-mute">
            feed {asset.reference.source}:{asset.reference.chain}
            {asset.quoteUnit === "SOL" && ref ? `, SOL $${ref.usdPerUnit.toFixed(2)}` : ""}
          </div>
          {cheapest && richest && cheapest !== richest && (
            <div className="mt-2 border-t border-line pt-2 text-[11px] text-ink">
              Cheapest {cheapest.chain}, richest {richest.chain}. Cross-venue spread{" "}
              {fmtPct(((richest.spotMid - cheapest.spotMid) / cheapest.spotMid) * 100)}.
            </div>
          )}
        </div>

        {snaps.map((m) => {
          const v = viewOf(m, d.tradeSize, rule);
          const tone = TONE_TEXT[v.tone];
          const cfg = asset.markets.find((x) => x.id === m.marketId)!;
          return (
            <div key={m.marketId} className={cn("border border-line bg-panel p-3", v.dim && "opacity-60")}>
              <div className="flex items-center justify-between gap-2">
                <div className="truncate text-[10px] uppercase tracking-widest text-mute">
                  {m.chain} / {m.venue}
                </div>
                <div className="flex shrink-0 gap-1">
                  <PhaseBadge state={d.phases[m.marketId]} rule={rule} side={m.side} />
                  <FeedBadge status={m.feedStatus} />
                </div>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <div className="text-[20px] font-semibold text-ink">
                  <Flash v={m.spotMid}>{m.hasData ? fmtPrice(m.spotMid, m.quoteUnit) : EMPTY}</Flash>
                </div>
                <div className={cn("text-[14px] font-semibold", tone)}>
                  <Flash v={m.gapSpotPct}>{m.hasData ? fmtPct(m.gapSpotPct) : EMPTY}</Flash>
                </div>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                <KV k={`Fill @${size}`} v={fmtPrice(v.effectivePrice, m.quoteUnit)} />
                <KV
                  k={`Net @${size}`}
                  v={
                    v.edgePct == null
                      ? EMPTY
                      : v.edgePct > 0
                        ? `${m.side === "buy" ? "BUY" : "SELL"} ${v.edgePct.toFixed(2)}%`
                        : `${v.edgePct.toFixed(2)}%`
                  }
                  cls={tone}
                />
                <KV k="Gap $ per token" v={m.hasData ? fmtUsdSigned(m.gapUsd) : EMPTY} cls={tone} />
                <KV k="Net $" v={fmtUsdSigned(v.netUsd, 0)} cls={tone} />
                <KV k="Pool liquidity" v={m.hasData && m.liquidityUsd ? fmtUsdCompact(m.liquidityUsd) : EMPTY} />
                <KV
                  k="Max size"
                  v={m.hasData ? `${m.maxSizeCapped ? ">" : ""}${fmtUsdCompact(m.maxSizeUsd)}` : EMPTY}
                />
                <KV k="Fee / half spread" v={m.hasData ? `${m.feeBps} bps` : EMPTY} />
                <KV k="Last OK" v={fmtAgo(m.lastOkTs, d.now)} />
              </dl>
              {m.error && <div className="mt-2 text-[10px] text-bad">{m.error}</div>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {cfg.links.map((l) => (
                  <a
                    key={l.label}
                    href={l.url}
                    target="_blank"
                    rel="noreferrer"
                    className="border border-line px-1.5 py-0.5 text-[11px] text-ink hover:bg-line"
                  >
                    {l.label} &gt;
                  </a>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-3 xl:grid-cols-3">
        <Panel
          title="Spot gap vs fair value"
          className="xl:col-span-2"
          right={
            <Seg
              value={range}
              onChange={setRange}
              options={(["1h", "24h", "7d", "30d"] as RangeKey[]).map((v) => ({ v, label: v }))}
            />
          }
        >
          <GapChart rows={rows} markets={asset.markets} firePct={rule.firePct} rearmPct={rule.rearmPct} range={range} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <SeriesLegend markets={asset.markets} />
            <div className="text-[10px] text-mute">
              <span className="text-buy">Green zone</span> discount past fire level,{" "}
              <span className="text-prem">amber zone</span> premium past fire level, grey band inside re-arm. Adelaide
              time.
            </div>
          </div>
        </Panel>

        <Panel title="Arb route">
          <div className="space-y-3 text-[12px] leading-relaxed">
            <div className={cn(dominant !== "buy" && "opacity-50")}>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-buy">
                When at a discount
              </div>
              <p className="text-ink">{asset.route.discount}</p>
            </div>
            <div className={cn(dominant !== "sell" && "opacity-50")}>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-prem">
                When at a premium
              </div>
              <p className="text-ink">{asset.route.premium}</p>
            </div>
            <p className="text-[10px] text-mute">
              Example route text from config. Confirm the mechanics, fees and timing with the issuer before sizing.
            </p>
          </div>
        </Panel>
      </div>

      <div className="grid gap-3 xl:grid-cols-3">
        <Panel title="Depth: net gap after costs by trade size">
          <DepthChart snaps={withData} markets={asset.markets} tradeSize={d.tradeSize} />
          <div className="mt-2 text-[10px] text-mute">
            Where a line meets zero the gap is closed. Dotted vertical line is your selected size ({size}).
          </div>
        </Panel>

        <Panel title="Past depeg events, last 30 days" className="xl:col-span-2">
          {events == null ? (
            <div className="py-6 text-center text-mute">Loading...</div>
          ) : !events.length ? (
            <div className="py-6 text-center text-mute">
              No moves past {rule.firePct.toFixed(2)}% in the last 30 days.
            </div>
          ) : (
            <div className="max-h-[300px] overflow-auto">
              <table className="w-full min-w-[560px] text-[11px]">
                <thead className="sticky top-0 bg-panel text-[10px] uppercase tracking-wider text-mute">
                  <tr className="border-b border-line">
                    <th className="py-1 pr-2 text-left font-normal">Start</th>
                    <th className="px-2 text-left font-normal">Market</th>
                    <th className="px-2 text-right font-normal">Peak gap</th>
                    <th className="px-2 text-right font-normal">Duration</th>
                    <th className="pl-2 text-left font-normal">How it resolved</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={`${e.marketId}:${e.startTs}`} className="border-b border-line/60 last:border-0">
                      <td className="whitespace-nowrap py-1 pr-2">{fmtDateTime(e.startTs)}</td>
                      <td className="px-2 text-mute">{marketName(e.marketId)}</td>
                      <td className={cn("px-2 text-right font-semibold", e.peakPct < 0 ? "text-buy" : "text-prem")}>
                        {fmtPct(e.peakPct)}
                      </td>
                      <td className="px-2 text-right">{fmtDuration(e.durationMs)}</td>
                      <td className={cn("pl-2", e.endTs ? "text-mute" : "text-ink")}>{e.resolution}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

function KV({ k, v, cls }: { k: string; v: string; cls?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-mute">{k}</dt>
      <dd className={cn("text-right", cls)}>{v}</dd>
    </div>
  );
}
