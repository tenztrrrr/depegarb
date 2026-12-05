import type { QuoteUnit } from "./types";

// All times are shown in Adelaide time, 12-hour clock. Never UTC.
const TZ = "Australia/Adelaide";
export const EMPTY = "--";

function parts(ts: number, opts: Intl.DateTimeFormatOptions) {
  const p = new Intl.DateTimeFormat("en-AU", { timeZone: TZ, ...opts }).formatToParts(new Date(ts));
  return (type: string) => p.find((x) => x.type === type)?.value ?? "";
}

/** e.g. 2:45pm ACDT */
export function fmtTime(ts: number | null | undefined, seconds = false): string {
  if (!ts) return EMPTY;
  const g = parts(ts, {
    hour: "numeric",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hour12: true,
    timeZoneName: "short",
  });
  const ampm = g("dayPeriod").toLowerCase().replace(/[^a-z]/g, "");
  return `${g("hour")}:${g("minute")}${seconds ? ":" + g("second") : ""}${ampm} ${g("timeZoneName")}`;
}

/** e.g. 5 Dec 2:45pm ACDT */
export function fmtDateTime(ts: number | null | undefined): string {
  if (!ts) return EMPTY;
  const g = parts(ts, { day: "numeric", month: "short" });
  return `${g("day")} ${g("month")} ${fmtTime(ts)}`;
}

/** Short axis label in Adelaide time. */
export function fmtAxis(ts: number, longRange: boolean): string {
  if (longRange) {
    const g = parts(ts, { day: "numeric", month: "short" });
    return `${g("day")} ${g("month")}`;
  }
  return fmtTime(ts).replace(/ [A-Z]+$/, "");
}

export function fmtAgo(ts: number | null | undefined, now: number): string {
  if (!ts || !now) return EMPTY;
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = m / 60;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)}h`;
  return `${(h / 24).toFixed(1)}d`;
}

export function fmtPct(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return EMPTY;
  return `${v > 0 ? "+" : ""}${v.toFixed(dp)}%`;
}

export function fmtUsdCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return EMPTY;
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "")}k`;
  return `$${v.toFixed(0)}`;
}

export function fmtUsdSigned(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return EMPTY;
  const s = Math.abs(v).toLocaleString("en-AU", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${v < 0 ? "-" : "+"}$${s}`;
}

export function fmtPrice(v: number | null | undefined, unit: QuoteUnit): string {
  if (v == null || !Number.isFinite(v)) return EMPTY;
  if (unit === "SOL") return `${v.toFixed(5)} SOL`;
  const dp = v >= 1000 ? 2 : 4;
  return `$${v.toLocaleString("en-AU", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
}
