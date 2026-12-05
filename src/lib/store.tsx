"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ASSET_BY_ID } from "./config/assets";
import { INITIAL_ALERT, stepAlert } from "./engine/alerts";
import { interp } from "./engine/compute";
import { fmtPct, fmtTime, fmtUsdCompact } from "./format";
import type { AlertLogEntry, AlertRule, AlertState, DeskSnapshot } from "./types";

const DEFAULT_POLL = Number(process.env.NEXT_PUBLIC_POLL_INTERVAL_MS ?? 30_000);
const LOG_CAP = 300;

export interface Toast {
  id: string;
  title: string;
  body: string;
  tone: "buy" | "prem";
  href: string;
}

interface Desk {
  snap: DeskSnapshot | null;
  sparks: Record<string, (number | null)[]>;
  /** Set when the desk's own API cannot be reached. */
  apiError: string | null;
  now: number;
  tradeSize: number;
  setTradeSize: (n: number) => void;
  pollMs: number;
  setPollMs: (n: number) => void;
  ruleFor: (assetId: string) => AlertRule;
  updateRule: (assetId: string, patch: Partial<AlertRule>) => void;
  resetRule: (assetId: string) => void;
  phases: Record<string, AlertState>;
  log: AlertLogEntry[];
  clearLog: () => void;
  toasts: Toast[];
  dismissToast: (id: string) => void;
}

const Ctx = createContext<Desk | null>(null);

export function useDesk(): Desk {
  const d = useContext(Ctx);
  if (!d) throw new Error("useDesk must be used inside DeskProvider");
  return d;
}

/** useState that is saved to localStorage. Loads after mount, so server and client HTML match. */
function usePersisted<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) setValue(JSON.parse(raw) as T);
    } catch {}
    loaded.current = true;
  }, [key]);
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const v = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          localStorage.setItem(key, JSON.stringify(v));
        } catch {}
        return v;
      });
    },
    [key],
  );
  return [value, set] as const;
}

export function DeskProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<DeskSnapshot | null>(null);
  const [sparks, setSparks] = useState<Record<string, (number | null)[]>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [tradeSize, setTradeSize] = usePersisted("desk.tradeSize", 10_000);
  const [pollMs, setPollMs] = usePersisted("desk.pollMs", DEFAULT_POLL);
  const [rules, setRules] = usePersisted<Record<string, AlertRule>>("desk.rules", {});
  const [log, setLog] = usePersisted<AlertLogEntry[]>("desk.alertLog", []);
  const [phases, setPhases] = useState<Record<string, AlertState>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);

  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const phasesRef = useRef(phases);
  const processedTs = useRef(0);

  const ruleFor = useCallback(
    (assetId: string): AlertRule => ({ ...ASSET_BY_ID[assetId]?.alertDefaults, ...rules[assetId] }) as AlertRule,
    [rules],
  );
  const updateRule = useCallback(
    (assetId: string, patch: Partial<AlertRule>) =>
      setRules((prev) => ({
        ...prev,
        [assetId]: { ...ASSET_BY_ID[assetId].alertDefaults, ...prev[assetId], ...patch },
      })),
    [setRules],
  );
  const resetRule = useCallback(
    (assetId: string) =>
      setRules((prev) => {
        const next = { ...prev };
        delete next[assetId];
        return next;
      }),
    [setRules],
  );

  // Keep the server-side alert worker on the same thresholds as this browser.
  useEffect(() => {
    const t = setTimeout(() => {
      fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rules),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
  }, [rules]);

  // Clock for "12s ago" labels.
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Poll the snapshot. A failed poll never stops the loop.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await fetch("/api/snapshot", { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as DeskSnapshot;
        if (alive) {
          setSnap(j);
          setApiError(null);
        }
      } catch (e) {
        if (alive) setApiError((e as Error).message || "Network error");
      } finally {
        if (alive) timer = setTimeout(tick, Math.max(5000, pollMs));
      }
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [pollMs]);

  // Sparklines change slowly, refresh every 5 minutes.
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/sparklines", { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => alive && setSparks(j))
        .catch(() => {});
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  // Alert engine. Runs once per new snapshot.
  useEffect(() => {
    if (!snap || snap.ts === processedTs.current) return;
    processedTs.current = snap.ts;
    const next = { ...phasesRef.current };

    for (const m of snap.markets) {
      // Never alert on numbers from a feed that is not healthy.
      if (!m.hasData || m.feedStatus !== "ok") continue;
      const asset = ASSET_BY_ID[m.assetId];
      const rule = { ...asset.alertDefaults, ...rulesRef.current[m.assetId] };
      const edge = interp(m.ladder, rule.sizeUsd, "edgePct");
      const { state, fired } = stepAlert(next[m.marketId] ?? INITIAL_ALERT, edge, m.side, rule, snap.ts);
      next[m.marketId] = state;
      if (!fired) continue;

      const dir = m.side === "buy" ? "discount" : "premium";
      const title = `${m.symbol} ${dir} ${fmtPct(edge)} on ${m.chain}`;
      const body = `${fmtPct(edge)} after costs at ${fmtUsdCompact(rule.sizeUsd)} on ${m.venue}. Spot gap ${fmtPct(m.gapSpotPct)}. ${fmtTime(snap.ts)}`;
      const entry: AlertLogEntry = {
        id: `${m.marketId}:${snap.ts}`,
        ts: snap.ts,
        assetId: m.assetId,
        marketId: m.marketId,
        symbol: m.symbol,
        chain: m.chain,
        venue: m.venue,
        side: m.side,
        edgePct: edge,
        gapSpotPct: m.gapSpotPct,
        sizeUsd: rule.sizeUsd,
        inApp: rule.inApp,
        // When the server runs alerting it sends Pushover itself, so the browser must not send a second one.
        pushover: rule.pushoverPriority == null ? "off" : snap.serverAlerting ? "server" : "pending",
      };
      setLog((prev) => [entry, ...prev].slice(0, LOG_CAP));

      if (rule.inApp) {
        const toast: Toast = {
          id: entry.id,
          title,
          body,
          tone: m.side === "buy" ? "buy" : "prem",
          href: `/asset/${m.assetId}`,
        };
        setToasts((prev) => [toast, ...prev].slice(0, 4));
        setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== toast.id)), 15_000);
      }

      if (rule.pushoverPriority != null && !snap.serverAlerting) {
        fetch("/api/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, message: body, priority: rule.pushoverPriority }),
        })
          .then((r) => r.json())
          .then((j: { delivered: boolean; reason: string | null }) =>
            j.delivered ? "sent" : j.reason === "not-configured" ? "not-configured" : "failed",
          )
          .catch(() => "failed" as const)
          .then((status) =>
            setLog((prev) =>
              prev.map((e) => (e.id === entry.id ? { ...e, pushover: status as AlertLogEntry["pushover"] } : e)),
            ),
          );
      }
    }

    phasesRef.current = next;
    setPhases(next);
  }, [snap, setLog]);

  const value: Desk = {
    snap,
    sparks,
    apiError,
    now,
    tradeSize,
    setTradeSize,
    pollMs,
    setPollMs,
    ruleFor,
    updateRule,
    resetRule,
    phases,
    log,
    clearLog: () => setLog([]),
    toasts,
    dismissToast: (id) => setToasts((prev) => prev.filter((t) => t.id !== id)),
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
