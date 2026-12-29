import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { fetchJson, getWebSocketUrl, postJson } from "@/lib/api";

export type LiveCoin = {
  symbol: string;
  name: string;
  price: number;
  market_cap: number;
  volume_24h: number;
  change_24h: number;
  hype_score: number;
  trust_score: number;
  sentiment_score: number;
  prediction: string;
  prediction_confidence: number;
  risk_level: string;
};

export type LiveAlert = {
  id: number;
  type: string;
  title: string;
  coin_symbol: string;
  message: string;
  severity: string;
  status: string;
  created_at: string;
};

export type LiveTrendPoint = {
  coin_symbol: string;
  ts: string;
  mentions: number;
  sentiment: number;
  price: number;
};

export type LiveSummary = {
  tracked_coins: number;
  average_hype_score: number;
  average_trust_score: number;
  active_alerts: number;
  market_sentiment: number;
};

export type LiveSnapshot = {
  event: string;
  timestamp: string;
  storage_backend: string;
  provider: string;
  tick_count: number;
  last_tick_at: string | null;
  live_updated_symbols: string[];
  summary: LiveSummary;
  trending: LiveCoin[];
  alerts: LiveAlert[];
  trend_points: LiveTrendPoint[];
};

export type ConnectionStatus = "connected" | "polling" | "reconnecting" | "offline";

type RealtimeContextValue = {
  status: ConnectionStatus;
  snapshot: LiveSnapshot | null;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
  tickCount: number;
  refreshNow: (includeSocial?: boolean) => Promise<void>;
};

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export const RealtimeProvider = ({ children }: { children: ReactNode }) => {
  const [status, setStatus] = useState<ConnectionStatus>("reconnecting");
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  const applySnapshot = useCallback((incoming: LiveSnapshot) => {
    if (!mountedRef.current || !incoming?.summary) return;
    setSnapshot(incoming);
  }, []);

  const fetchSnapshotHttp = useCallback(async () => {
    try {
      const data = await fetchJson<LiveSnapshot>("/realtime/snapshot");
      applySnapshot(data);
      if (mountedRef.current) {
        setStatus((prev) => (prev === "connected" ? "connected" : "polling"));
      }
    } catch {
      if (mountedRef.current) {
        setStatus((prev) => (prev === "connected" ? "connected" : "offline"));
      }
    }
  }, [applySnapshot]);

  const refreshNow = useCallback(
    async (includeSocial = false) => {
      setIsRefreshing(true);
      try {
        const result = await postJson<{ snapshot?: LiveSnapshot }, Record<string, never>>(
          `/realtime/refresh?include_social=${includeSocial ? "true" : "false"}`,
          {}
        );
        if (result?.snapshot) {
          applySnapshot(result.snapshot);
        } else {
          await fetchSnapshotHttp();
        }
      } catch {
        // Fallback to snapshot read if refresh fails.
        await fetchSnapshotHttp();
      } finally {
        if (mountedRef.current) {
          setIsRefreshing(false);
        }
      }
    },
    [applySnapshot, fetchSnapshotHttp]
  );

  useEffect(() => {
    mountedRef.current = true;
    let retryDelay = 2500;

    const connectWs = () => {
      if (!mountedRef.current) return;
      try {
        const ws = new WebSocket(getWebSocketUrl("/ws/live"));
        wsRef.current = ws;

        ws.onopen = () => {
          retryDelay = 2500;
          if (mountedRef.current) {
            setStatus("connected");
          }
        };

        ws.onmessage = (event) => {
          try {
            const parsed = JSON.parse(event.data) as LiveSnapshot;
            if (parsed.event === "pong") return;
            applySnapshot(parsed);
          } catch {
            // Ignore malformed keepalive frames.
          }
        };

        ws.onerror = () => {
          ws.close();
        };

        ws.onclose = () => {
          wsRef.current = null;
          if (!mountedRef.current) return;
          setStatus("reconnecting");
          reconnectTimerRef.current = setTimeout(() => {
            retryDelay = Math.min(15000, Math.round(retryDelay * 1.5));
            connectWs();
          }, retryDelay);
        };
      } catch {
        setStatus("polling");
      }
    };

    void fetchSnapshotHttp();
    connectWs();

    // Backup polling when WebSocket is disconnected or proxied.
    pollTimerRef.current = setInterval(() => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        void fetchSnapshotHttp();
      }
    }, 15000);

    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [applySnapshot, fetchSnapshotHttp]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      snapshot,
      isRefreshing,
      lastUpdatedAt: snapshot?.last_tick_at || snapshot?.timestamp || null,
      tickCount: snapshot?.tick_count || 0,
      refreshNow,
    }),
    [status, snapshot, isRefreshing, refreshNow]
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
};

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    return {
      status: "offline",
      snapshot: null,
      isRefreshing: false,
      lastUpdatedAt: null,
      tickCount: 0,
      refreshNow: async () => {},
    };
  }
  return ctx;
}
