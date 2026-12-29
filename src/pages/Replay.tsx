import { useState, useEffect, useMemo, useRef } from "react";
import { motion } from "framer-motion";
import { Play, Pause, SkipBack, SkipForward, Clock, TrendingUp, Flame, BarChart3 } from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { Button } from "@/components/ui/button";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import TopBar from "@/components/dashboard/TopBar";
import { fetchJson, formatPrice } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";

type TrendPoint = {
  coin_symbol: string;
  ts: string;
  mentions: number;
  sentiment: number;
  price: number;
};

type ReplayEvent = {
  id: number;
  coin_symbol: string;
  event_type: string;
  description: string;
  impact_score: number;
  occurred_at: string;
};

const eventColors: Record<string, string> = {
  "mention-spike": "bg-primary text-primary-foreground",
  "exchange-flow": "bg-destructive text-destructive-foreground",
  "sentiment-shift": "bg-secondary text-secondary-foreground",
};

type TooltipEntry = { name?: string; value?: number | string; color?: string };
const CustomTooltip = ({ active, payload, label }: { active?: boolean; payload?: TooltipEntry[]; label?: string }) => {
  if (!active || !payload) return null;
  return (
    <div className="glass-strong rounded-lg p-3 text-xs space-y-1">
      <div className="font-semibold text-foreground">{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color }}>{p.name}: {p.value}</div>
      ))}
    </div>
  );
};

const Replay = () => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [timeFilter, setTimeFilter] = useState("30d");
  const [search, setSearch] = useState("");
  const [selectedCoin, setSelectedCoin] = useState("DOGE");
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [speed, setSpeed] = useState(400);

  const { snapshot, tickCount } = useRealtime();
  const [trendPoints, setTrendPoints] = useState<TrendPoint[]>([]);
  const [events, setEvents] = useState<ReplayEvent[]>([]);

  const coinTabs = useMemo(() => {
    const base = snapshot?.trending?.length
      ? snapshot.trending.slice(0, 6).map((c) => c.symbol)
      : ["DOGE", "PEPE", "SHIB", "WIF", "BONK"];
    const term = search.trim().toUpperCase();
    return term ? base.filter((s) => s.includes(term)) : base;
  }, [snapshot, search]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const [trendRes, eventRes] = await Promise.allSettled([
          fetchJson<TrendPoint[]>(`/dashboard/trend-chart?symbol=${encodeURIComponent(selectedCoin)}&limit=40`),
          fetchJson<ReplayEvent[]>(`/replay/events?symbol=${encodeURIComponent(selectedCoin)}&limit=20`),
        ]);
        if (!mounted) return;
        if (trendRes.status === "fulfilled") {
          setTrendPoints(trendRes.value.slice().reverse());
        }
        if (eventRes.status === "fulfilled") {
          setEvents(eventRes.value);
        }
      } catch {
        // Keep last state.
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [selectedCoin, tickCount]);

  const data = useMemo(() => {
    if (trendPoints.length === 0) {
      return [{ day: 1, label: "Now", hype: 50, mentions: 100, sentiment: 50, price: 0 }];
    }
    const maxMentions = Math.max(...trendPoints.map((p) => p.mentions), 1);
    const minMentions = Math.min(...trendPoints.map((p) => p.mentions), 0);
    const span = Math.max(1, maxMentions - minMentions);

    return trendPoints.map((p, idx) => {
      const normalizedMentions = Math.round(((p.mentions - minMentions) / span) * 70 + 20);
      const hype = Math.min(100, Math.max(10, Math.round(normalizedMentions * 0.6 + p.sentiment * 0.4)));
      return {
        day: idx + 1,
        label: new Date(p.ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
        hype,
        mentions: p.mentions,
        sentiment: p.sentiment,
        price: p.price,
      };
    });
  }, [trendPoints]);

  useEffect(() => {
    if (position >= data.length) {
      setPosition(Math.max(0, data.length - 1));
    }
  }, [data.length, position]);

  useEffect(() => {
    if (playing) {
      intervalRef.current = setInterval(() => {
        setPosition((prev) => {
          if (prev >= data.length - 1) {
            setPlaying(false);
            return prev;
          }
          return prev + 1;
        });
      }, speed);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [playing, speed, data.length]);

  const safePos = Math.min(position, Math.max(0, data.length - 1));
  const visibleData = data.slice(0, safePos + 1);
  const current = data[safePos];
  const peakHype = Math.max(...data.map((d) => d.hype));

  return (
    <div className="min-h-screen bg-background flex">
      <DashboardSidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        <TopBar search={search} onSearchChange={setSearch} timeFilter={timeFilter} onTimeFilterChange={setTimeFilter} onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)} />
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <h2 className="text-lg font-bold text-foreground">⏳ Hype Replay ({selectedCoin})</h2>
              <p className="text-xs text-muted-foreground">Replay live & historical hype trajectory from backend trend points</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {coinTabs.map((sym) => (
                <button
                  key={sym}
                  onClick={() => {
                    setSelectedCoin(sym);
                    setPosition(0);
                    setPlaying(false);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    selectedCoin === sym ? "bg-primary/20 text-primary glow-border" : "text-muted-foreground hover:text-foreground bg-muted/30"
                  }`}
                >
                  ${sym}
                </button>
              ))}
            </div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: "Current Hype", value: `${current.hype}%`, icon: Flame, color: current.hype === peakHype ? "text-warning" : "text-primary" },
              { label: "Mentions", value: current.mentions.toLocaleString(), icon: BarChart3, color: "text-secondary" },
              { label: "Sentiment", value: `${current.sentiment}%`, icon: TrendingUp, color: current.sentiment > 60 ? "text-success" : "text-warning" },
              { label: "Step / Price", value: `${safePos + 1}/${data.length} (${formatPrice(current.price)})`, icon: Clock, color: "text-muted-foreground" },
            ].map((s) => (
              <div key={s.label} className="metric-card">
                <s.icon className={`w-5 h-5 ${s.color} mb-3`} />
                <div className="text-xs text-muted-foreground mb-1">{s.label}</div>
                <span className={`text-lg font-bold font-mono ${s.color}`}>{s.value}</span>
              </div>
            ))}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="glass rounded-2xl p-6 glow-border">
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={visibleData}>
                <defs>
                  <linearGradient id="rHype" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(217, 91%, 60%)" stopOpacity={0.4} />
                    <stop offset="100%" stopColor="hsl(217, 91%, 60%)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="rMentions" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(270, 70%, 60%)" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="hsl(270, 70%, 60%)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(228, 12%, 16%)" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="hype" name="Hype" stroke="hsl(217, 91%, 60%)" fill="url(#rHype)" strokeWidth={2} />
                <Area type="monotone" dataKey="mentions" name="Mentions" stroke="hsl(270, 70%, 60%)" fill="url(#rMentions)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>

            <div className="mt-4 space-y-3">
              <input
                type="range"
                min={0}
                max={Math.max(0, data.length - 1)}
                value={safePos}
                onChange={(e) => {
                  setPosition(Number(e.target.value));
                  setPlaying(false);
                }}
                className="w-full h-1 appearance-none bg-muted rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:cursor-pointer"
              />
              <div className="flex items-center justify-center gap-3">
                <Button variant="ghost" size="icon" className="w-8 h-8" onClick={() => { setPosition(0); setPlaying(false); }}>
                  <SkipBack className="w-3.5 h-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="w-10 h-10 glow-border rounded-full"
                  onClick={() => {
                    if (safePos >= data.length - 1) setPosition(0);
                    setPlaying(!playing);
                  }}
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </Button>
                <Button variant="ghost" size="icon" className="w-8 h-8" onClick={() => { setPosition(Math.max(0, data.length - 1)); setPlaying(false); }}>
                  <SkipForward className="w-3.5 h-3.5" />
                </Button>
                <div className="ml-4 flex items-center gap-2">
                  {[200, 400, 800].map((s) => (
                    <button key={s} onClick={() => setSpeed(s)} className={`px-2 py-0.5 rounded text-[10px] font-mono ${speed === s ? "bg-primary/20 text-primary" : "text-muted-foreground"}`}>
                      {s === 200 ? "2x" : s === 400 ? "1x" : "0.5x"}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>

          <div className="grid lg:grid-cols-2 gap-6">
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="glass rounded-2xl p-6 glow-border-secondary">
              <h3 className="text-sm font-semibold text-foreground mb-1">📊 Timeline Intensity Bars</h3>
              <p className="text-xs text-muted-foreground mb-5">Click any bar to jump to that snapshot</p>
              <div className="h-40 flex items-end gap-[3px]">
                {data.map((d, i) => (
                  <div
                    key={i}
                    className="flex-1 rounded-t-sm transition-all duration-300 cursor-pointer relative group"
                    onClick={() => {
                      setPosition(i);
                      setPlaying(false);
                    }}
                    style={{
                      height: `${d.hype}%`,
                      background:
                        i <= safePos
                          ? i === safePos
                            ? "linear-gradient(to top, hsl(270, 70%, 60%), hsl(217, 91%, 60%))"
                            : "linear-gradient(to top, hsl(217, 91%, 60%), hsl(270, 70%, 60%))"
                          : "hsl(228, 12%, 14%)",
                      opacity: i <= safePos ? 1 : 0.25,
                      boxShadow: i === safePos ? "0 0 12px hsla(217, 91%, 60%, 0.5)" : "none",
                    }}
                  >
                    <div className="absolute -top-7 left-1/2 -translate-x-1/2 glass-strong rounded px-1.5 py-0.5 text-[9px] text-foreground opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                      {d.label}: {d.hype}%
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>

            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="glass rounded-2xl p-6 glow-border">
              <h3 className="text-sm font-semibold text-foreground mb-1">📌 Catalyst Events ({selectedCoin})</h3>
              <p className="text-xs text-muted-foreground mb-5">Recorded market & social triggers from database</p>
              <div className="space-y-3">
                {events.length === 0 ? (
                  <div className="text-xs text-muted-foreground rounded-xl border border-border/60 p-4">
                    No recorded catalyst events yet for ${selectedCoin}. Switch to DOGE, PEPE, or WIF to inspect recorded triggers.
                  </div>
                ) : (
                  events.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center gap-3 p-3 rounded-xl border border-border transition-all"
                    >
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${eventColors[e.event_type] || "bg-primary text-primary-foreground"}`}>
                        Impact {e.impact_score}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs text-foreground">{e.description}</div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          {new Date(e.occurred_at).toLocaleString()}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-muted-foreground">{e.event_type}</span>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        </main>
      </div>
    </div>
  );
};

export default Replay;
