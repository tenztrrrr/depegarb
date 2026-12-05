"use client";

import { useState } from "react";
import { FeedBadge, MockBadge, Panel, cn } from "@/components/ui";
import { fmtAgo, fmtTime } from "@/lib/format";
import { useDesk } from "@/lib/store";
import type { HealthProbe } from "@/lib/types";

const ORDER = { blind: 0, stale: 1, retrying: 2, ok: 3 } as const;

export default function HealthPage() {
  const d = useDesk();
  const [probes, setProbes] = useState<Record<string, HealthProbe> | null>(null);
  const [probing, setProbing] = useState(false);

  const probe = async () => {
    setProbing(true);
    try {
      const r = await fetch("/api/health", { method: "POST" });
      setProbes((await r.json()).probes);
    } catch {
      setProbes(null);
    } finally {
      setProbing(false);
    }
  };

  const feeds = [...(d.snap?.health ?? [])].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.key.localeCompare(b.key));
  const broken = feeds.filter((f) => f.status !== "ok").length;
  const deskOk = !d.apiError;

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4">
        <Stat k="Feeds" v={String(feeds.length)} />
        <Stat k="Healthy" v={String(feeds.length - broken)} />
        <Stat k="Broken" v={String(broken)} bad={broken > 0} />
        <Stat k="Stale after" v={d.snap ? `${d.snap.staleAfterMin} min` : "--"} />
      </div>

      <Panel
        title="Data sources"
        right={
          <button
            onClick={probe}
            disabled={probing}
            className="border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-line disabled:opacity-50"
          >
            {probing ? "Probing..." : "Probe all now"}
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-[12px]">
            <thead className="text-[10px] uppercase tracking-wider text-mute">
              <tr className="border-b border-line">
                <th className="py-1.5 pr-2 text-left font-normal">Status</th>
                <th className="px-2 text-left font-normal">Feed</th>
                <th className="px-2 text-left font-normal">Role</th>
                <th className="px-2 text-left font-normal">Used by</th>
                <th className="px-2 text-left font-normal">Last OK (Adelaide)</th>
                <th className="px-2 text-right font-normal">Latency</th>
                <th className="pl-2 text-left font-normal">Error</th>
              </tr>
            </thead>
            <tbody>
              <tr className={cn("border-b border-line/60", !deskOk && "bg-bad/10")}>
                <td className="py-1.5 pr-2">
                  <FeedBadge status={deskOk ? "ok" : d.snap ? "retrying" : "blind"} />
                </td>
                <td className="px-2 font-semibold text-ink">desk API</td>
                <td className="px-2 text-mute">this app's /api/snapshot</td>
                <td className="px-2 text-mute">everything</td>
                <td className="px-2">
                  {fmtTime(d.snap?.ts, true)} <span className="text-mute">({fmtAgo(d.snap?.ts, d.now)})</span>
                </td>
                <td className="px-2 text-right text-mute">--</td>
                <td className="pl-2 text-bad">{d.apiError ?? ""}</td>
              </tr>
              {feeds.map((f) => {
                const p = probes?.[f.key];
                return (
                  <tr key={f.key} className={cn("border-b border-line/60 last:border-0", f.status !== "ok" && "bg-bad/10")}>
                    <td className="py-1.5 pr-2">
                      <FeedBadge status={f.status} />
                    </td>
                    <td className="px-2">
                      <span className="font-semibold text-ink">{f.key}</span> {f.mock && <MockBadge />}
                    </td>
                    <td className="px-2 text-mute">{f.role}</td>
                    <td className="px-2 text-mute">{f.usedBy.join(", ")}</td>
                    <td className="whitespace-nowrap px-2">
                      {f.lastOkTs ? (
                        <>
                          {fmtTime(f.lastOkTs, true)} <span className="text-mute">({fmtAgo(f.lastOkTs, d.now)})</span>
                        </>
                      ) : (
                        <span className="text-bad">never</span>
                      )}
                    </td>
                    <td className="px-2 text-right">
                      {f.latencyMs != null ? `${f.latencyMs} ms` : "--"}
                      {p && <div className="text-[10px] text-mute">probe {p.ok ? `${p.latencyMs} ms` : "failed"}</div>}
                    </td>
                    <td className="pl-2 text-bad">{f.error ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-mute">
          OK = last read worked. RETRY = last read failed, last good read is recent. STALE = no good read for longer
          than the stale limit. BLIND = no good read since the server started. Each feed is read independently, so a
          broken feed only affects the markets that use it. Feeds tagged MOCK are served by the mock adapter.
        </p>
      </Panel>
    </div>
  );
}

function Stat({ k, v, bad }: { k: string; v: string; bad?: boolean }) {
  return (
    <div className={cn("border bg-panel px-3 py-2", bad ? "border-bad" : "border-line")}>
      <div className="text-[10px] uppercase tracking-widest text-mute">{k}</div>
      <div className={cn("text-[18px] font-semibold", bad ? "text-bad" : "text-ink")}>{v}</div>
    </div>
  );
}
