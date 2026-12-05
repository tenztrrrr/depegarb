import type { Tone } from "@/lib/engine/compute";
import { TONE_HEX } from "./ui";

/** 24h gap sparkline. The faint horizontal line is zero gap (fair value). */
export function Sparkline({
  data,
  tone,
  width = 96,
  height = 24,
}: {
  data?: (number | null)[];
  tone: Tone;
  width?: number;
  height?: number;
}) {
  const pts = (data ?? []).map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v != null);
  if (pts.length < 2) return <svg width={width} height={height} aria-hidden />;
  const n = (data ?? []).length - 1;
  const lo = Math.min(0, ...pts.map((p) => p.v));
  const hi = Math.max(0, ...pts.map((p) => p.v));
  const span = hi - lo || 1;
  const x = (i: number) => (i / n) * (width - 2) + 1;
  const y = (v: number) => height - 2 - ((v - lo) / span) * (height - 4);
  return (
    <svg width={width} height={height} role="img" aria-label="Gap over the last 24 hours">
      <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="#2a323d" strokeWidth={1} />
      <polyline
        fill="none"
        stroke={TONE_HEX[tone]}
        strokeWidth={1.25}
        points={pts.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")}
      />
    </svg>
  );
}
