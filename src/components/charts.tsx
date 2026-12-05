"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtAxis, fmtDateTime, fmtUsdCompact } from "@/lib/format";
import type { HistoryRow, MarketConfig, MarketSnapshot, RangeKey } from "@/lib/types";

// Series are told apart by line style, not colour, because colour is reserved for meaning.
const STYLES = [
  { stroke: "#d7dde5", dash: undefined },
  { stroke: "#d7dde5", dash: "5 3" },
  { stroke: "#9aa5b1", dash: "1 3" },
];
const AXIS = { stroke: "#2a323d", tick: { fill: "#7b8794", fontSize: 10 }, tickLine: false };
const TIP = {
  contentStyle: { background: "#0a0c0f", border: "1px solid #1e252e", borderRadius: 0, fontSize: 11 },
  labelStyle: { color: "#7b8794" },
  itemStyle: { color: "#d7dde5" },
};

/** Round axis ticks (0.1, 0.2, 0.25, 0.5, 1...) that always include zero. */
function niceTicks(lo: number, hi: number, target = 6): number[] {
  const raw = (hi - lo) / target;
  const step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10].find((s) => s >= raw) ?? 10;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toFixed(4)));
  return out;
}

export function SeriesLegend({ markets }: { markets: MarketConfig[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-mute">
      {markets.map((m, i) => (
        <span key={m.id} className="flex items-center gap-1.5">
          <svg width="22" height="6">
            <line
              x1="0"
              x2="22"
              y1="3"
              y2="3"
              stroke={STYLES[i % 3].stroke}
              strokeWidth="1.5"
              strokeDasharray={STYLES[i % 3].dash}
            />
          </svg>
          {m.chain} / {m.venue}
        </span>
      ))}
    </div>
  );
}

/** Spot gap over time. Grey band = inside re-arm level. Green and amber zones = beyond the fire level. */
export function GapChart({
  rows,
  markets,
  firePct,
  rearmPct,
  range,
}: {
  rows: HistoryRow[];
  markets: MarketConfig[];
  firePct: number;
  rearmPct: number;
  range: RangeKey;
}) {
  const vals = rows.flatMap((r) => markets.map((m) => r[m.id])).filter((v): v is number => typeof v === "number");
  const lo = Math.min(-firePct * 1.5, ...vals) * 1.08;
  const hi = Math.max(firePct * 1.5, ...vals) * 1.08;
  const long = range === "7d" || range === "30d";

  return (
    <ResponsiveContainer width="100%" height={280}>
      <LineChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="#1e252e" vertical={false} />
        <ReferenceArea y1={firePct} y2={hi} fill="#f5a623" fillOpacity={0.09} ifOverflow="hidden" />
        <ReferenceArea y1={lo} y2={-firePct} fill="#3ddc84" fillOpacity={0.09} ifOverflow="hidden" />
        <ReferenceArea y1={-rearmPct} y2={rearmPct} fill="#6b7480" fillOpacity={0.16} ifOverflow="hidden" />
        <ReferenceLine y={0} stroke="#7b8794" strokeWidth={1} />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(t: number) => fmtAxis(t, long)}
          minTickGap={48}
          {...AXIS}
        />
        <YAxis
          domain={[lo, hi]}
          ticks={niceTicks(lo, hi)}
          tickFormatter={(v: number) => `${v.toFixed(2)}%`}
          width={54}
          allowDataOverflow
          {...AXIS}
        />
        <Tooltip
          {...TIP}
          labelFormatter={(t) => fmtDateTime(Number(t))}
          formatter={(v) => `${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(3)}%`}
        />
        {markets.map((m, i) => (
          <Line
            key={m.id}
            dataKey={m.id}
            name={`${m.chain} / ${m.venue}`}
            type="linear"
            stroke={STYLES[i % 3].stroke}
            strokeDasharray={STYLES[i % 3].dash}
            strokeWidth={1.4}
            dot={false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Net gap after costs as trade size grows. Where a line crosses zero, the gap is closed. */
export function DepthChart({
  snaps,
  markets,
  tradeSize,
}: {
  snaps: MarketSnapshot[];
  markets: MarketConfig[];
  tradeSize: number;
}) {
  const sizes = snaps.find((s) => s.ladder.length)?.ladder.map((p) => p.sizeUsd) ?? [];
  const rows = sizes.map((size, i) => {
    const row: Record<string, number> = { size };
    for (const s of snaps) if (s.ladder[i]) row[s.marketId] = s.ladder[i].edgePct;
    return row;
  });
  if (!rows.length) return <div className="py-10 text-center text-mute">No quotes yet</div>;
  // Keep the profitable region readable: thin pools go deeply negative at large sizes, so clip them.
  const top = Math.max(0.2, ...snaps.flatMap((s) => s.ladder.map((p) => p.edgePct))) * 1.25;
  const lo = -top;

  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="#1e252e" vertical={false} />
        <ReferenceLine y={0} stroke="#7b8794" strokeWidth={1} />
        <ReferenceLine x={Math.min(Math.max(tradeSize, sizes[0]), sizes[sizes.length - 1])} stroke="#7b8794" strokeDasharray="2 3" />
        <XAxis
          dataKey="size"
          type="number"
          scale="log"
          domain={["dataMin", "dataMax"]}
          ticks={[1000, 10_000, 100_000, 1_000_000]}
          tickFormatter={(v: number) => fmtUsdCompact(v)}
          {...AXIS}
        />
        <YAxis
          domain={[lo, top]}
          ticks={niceTicks(lo, top, 5)}
          tickFormatter={(v: number) => `${v.toFixed(2)}%`}
          width={54}
          allowDataOverflow
          {...AXIS}
        />
        <Tooltip
          {...TIP}
          labelFormatter={(v) => `Trade size ${fmtUsdCompact(Number(v))}`}
          formatter={(v) => `${Number(v).toFixed(3)}% net`}
        />
        {markets.map((m, i) => (
          <Line
            key={m.id}
            dataKey={m.id}
            name={`${m.chain} / ${m.venue}`}
            type="linear"
            stroke={STYLES[i % 3].stroke}
            strokeDasharray={STYLES[i % 3].dash}
            strokeWidth={1.4}
            dot={{ r: 1.5, fill: "#d7dde5", strokeWidth: 0 }}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
