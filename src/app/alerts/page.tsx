"use client";

import Link from "next/link";
import { useState } from "react";
import { Panel, PhaseBadge, cn } from "@/components/ui";
import { ASSETS, KIND_LABEL, TRADE_PRESETS } from "@/lib/config/assets";
import { fmtDateTime, fmtPct, fmtUsdCompact } from "@/lib/format";
import { useDesk } from "@/lib/store";
import type { AlertLogEntry, PushoverPriority } from "@/lib/types";

const PRIORITIES: { v: string; label: string }[] = [
  { v: "off", label: "Off" },
  { v: "-1", label: "Quiet (-1)" },
  { v: "0", label: "Normal (0)" },
  { v: "1", label: "High (1)" },
  { v: "2", label: "Emergency (2)" },
];

const PUSH_LABEL: Record<AlertLogEntry["pushover"], string> = {
  off: "off",
  pending: "sending",
  sent: "sent",
  "not-configured": "no keys set",
  failed: "FAILED",
  server: "sent by server",
};

export default function AlertsPage() {
  const d = useDesk();
  const [test, setTest] = useState<string | null>(null);

  const sendTest = async () => {
    setTest("Sending...");
    try {
      const r = await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Depeg Arb Desk test", message: "Pushover delivery works.", priority: 0 }),
      });
      const j = (await r.json()) as { delivered: boolean; reason: string | null };
      setTest(
        j.delivered
          ? "Delivered."
          : j.reason === "not-configured"
            ? "Not configured. Set PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY in .env.local."
            : `Failed: ${j.reason}`,
      );
    } catch (e) {
      setTest(`Failed: ${(e as Error).message}`);
    }
  };

  const num = (assetId: string, key: "firePct" | "rearmPct" | "confirmReads", value: number, step: number) => (
    <input
      type="number"
      min={key === "confirmReads" ? 1 : 0}
      step={step}
      value={value}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n) && n >= 0) d.updateRule(assetId, { [key]: key === "confirmReads" ? Math.max(1, Math.round(n)) : n });
      }}
      className="w-16 border border-line bg-bg px-1.5 py-1 text-right text-ink"
    />
  );

  return (
    <div className="space-y-3">
      <Panel
        title="Thresholds per asset"
        right={
          <div className="flex items-center gap-2 text-[11px]">
            {test && <span className="text-mute">{test}</span>}
            <button onClick={sendTest} className="border border-line px-2 py-0.5 text-ink hover:bg-line">
              Send Pushover test
            </button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-[12px]">
            <thead className="text-[10px] uppercase tracking-wider text-mute">
              <tr className="border-b border-line">
                <th className="py-1.5 pr-2 text-left font-normal">Asset</th>
                <th className="px-2 text-right font-normal">Fire %</th>
                <th className="px-2 text-right font-normal">Re-arm %</th>
                <th className="px-2 text-right font-normal">Reads to confirm</th>
                <th className="px-2 text-left font-normal">Trade size</th>
                <th className="px-2 text-left font-normal">Direction</th>
                <th className="px-2 text-left font-normal">In-app</th>
                <th className="px-2 text-left font-normal">Pushover</th>
                <th className="px-2 text-left font-normal">State by market</th>
                <th className="pl-2" />
              </tr>
            </thead>
            <tbody>
              {ASSETS.map((a) => {
                const r = d.ruleFor(a.id);
                const invalid = r.rearmPct >= r.firePct;
                return (
                  <tr key={a.id} className="border-b border-line/60 last:border-0">
                    <td className="py-1.5 pr-2">
                      <Link href={`/asset/${a.id}`} className="font-semibold text-ink hover:underline">
                        {a.symbol}
                      </Link>
                      <div className="text-[10px] text-mute">{KIND_LABEL[a.kind]}</div>
                    </td>
                    <td className="px-2 text-right">{num(a.id, "firePct", r.firePct, 0.05)}</td>
                    <td className="px-2 text-right">
                      {num(a.id, "rearmPct", r.rearmPct, 0.05)}
                      {invalid && <div className="text-[10px] text-bad">must be under fire %</div>}
                    </td>
                    <td className="px-2 text-right">{num(a.id, "confirmReads", r.confirmReads, 1)}</td>
                    <td className="px-2">
                      <select
                        value={r.sizeUsd}
                        onChange={(e) => d.updateRule(a.id, { sizeUsd: Number(e.target.value) })}
                      >
                        {[...new Set([...TRADE_PRESETS, r.sizeUsd])].sort((x, y) => x - y).map((v) => (
                          <option key={v} value={v}>
                            {fmtUsdCompact(v)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2">
                      <select
                        value={r.direction}
                        onChange={(e) => d.updateRule(a.id, { direction: e.target.value as typeof r.direction })}
                      >
                        <option value="both">both</option>
                        <option value="discount">discount only</option>
                        <option value="premium">premium only</option>
                      </select>
                    </td>
                    <td className="px-2">
                      <button
                        role="switch"
                        aria-checked={r.inApp}
                        onClick={() => d.updateRule(a.id, { inApp: !r.inApp })}
                        className={cn(
                          "w-12 border px-2 py-0.5 text-[11px]",
                          r.inApp ? "border-ink bg-ink text-black" : "border-line text-mute",
                        )}
                      >
                        {r.inApp ? "ON" : "OFF"}
                      </button>
                    </td>
                    <td className="px-2">
                      <select
                        value={r.pushoverPriority == null ? "off" : String(r.pushoverPriority)}
                        onChange={(e) =>
                          d.updateRule(a.id, {
                            pushoverPriority:
                              e.target.value === "off" ? null : (Number(e.target.value) as PushoverPriority),
                          })
                        }
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p.v} value={p.v}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2">
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {a.markets.map((m) => {
                          const s = d.snap?.markets.find((x) => x.marketId === m.id);
                          return (
                            <span key={m.id} className="flex items-center gap-1 text-[10px] text-mute">
                              {m.chain}
                              <PhaseBadge state={d.phases[m.id]} rule={r} side={s?.side ?? "buy"} />
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="pl-2 text-right">
                      <button onClick={() => d.resetRule(a.id)} className="text-[10px] text-mute hover:text-ink">
                        reset
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-mute">
          An alert fires when the gap after costs at the chosen trade size stays at or above Fire % for the set number
          of reads in a row. It will not fire again until the gap falls to Re-arm % or lower. Alerts never fire from a
          stale or blind feed. The server checks these rules around the clock and sends Pushover itself, so your phone is pinged even with
          no tab open. Rules are saved in this browser and synced to the server whenever the dashboard is open. After
          a server restart the config defaults apply until you next open it.
        </p>
      </Panel>

      <Panel
        title={`Fired alerts (${d.log.length})`}
        right={
          d.log.length > 0 && (
            <button onClick={d.clearLog} className="text-[11px] text-mute hover:text-ink">
              Clear log
            </button>
          )
        }
      >
        {!d.log.length ? (
          <div className="py-6 text-center text-mute">Nothing has fired yet.</div>
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full min-w-[720px] text-[11px]">
              <thead className="sticky top-0 bg-panel text-[10px] uppercase tracking-wider text-mute">
                <tr className="border-b border-line">
                  <th className="py-1 pr-2 text-left font-normal">Time (Adelaide)</th>
                  <th className="px-2 text-left font-normal">Market</th>
                  <th className="px-2 text-left font-normal">Direction</th>
                  <th className="px-2 text-right font-normal">Net gap</th>
                  <th className="px-2 text-right font-normal">Spot gap</th>
                  <th className="px-2 text-right font-normal">Size</th>
                  <th className="px-2 text-left font-normal">In-app</th>
                  <th className="pl-2 text-left font-normal">Pushover</th>
                </tr>
              </thead>
              <tbody>
                {d.log.map((e) => (
                  <tr key={e.id} className="border-b border-line/60 last:border-0">
                    <td className="whitespace-nowrap py-1 pr-2">{fmtDateTime(e.ts)}</td>
                    <td className="px-2">
                      <Link href={`/asset/${e.assetId}`} className="font-semibold text-ink hover:underline">
                        {e.symbol}
                      </Link>{" "}
                      <span className="text-mute">
                        {e.chain} / {e.venue}
                      </span>
                    </td>
                    <td className={cn("px-2 font-semibold", e.side === "buy" ? "text-buy" : "text-prem")}>
                      {e.side === "buy" ? "DISCOUNT" : "PREMIUM"}
                    </td>
                    <td className={cn("px-2 text-right", e.side === "buy" ? "text-buy" : "text-prem")}>
                      {e.edgePct.toFixed(2)}%
                    </td>
                    <td className="px-2 text-right">{fmtPct(e.gapSpotPct)}</td>
                    <td className="px-2 text-right">{fmtUsdCompact(e.sizeUsd)}</td>
                    <td className="px-2 text-mute">{e.inApp ? "shown" : "off"}</td>
                    <td className={cn("pl-2", e.pushover === "failed" ? "text-bad" : "text-mute")}>
                      {PUSH_LABEL[e.pushover]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
