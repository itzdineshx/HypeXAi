import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, BarChart, Bar, PieChart, Pie, Cell } from "recharts";
import { TrendingUp, TrendingDown, ArrowUpRight, Flame, Eye, MessageSquare, AlertTriangle, RefreshCw, BrainCircuit } from "lucide-react";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import TopBar from "@/components/dashboard/TopBar";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { fetchJson, formatCompactNumber, formatPercent, formatPrice, postJson, timeAgo } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";

type TrendPoint = {
  coin_symbol: string;
  ts: string;
  mentions: number;
  sentiment: number;
  price: number;
};

type CoinItem = {
  symbol: string;
  name: string;
  price: number;
  change_24h: number;
  hype_score: number;
  sentiment_score: number;
  trust_score: number;
  volume_24h: number;
  prediction: string;
};

type SocialPost = {
  source: string;
  post_id?: string;
  author?: string;
  context?: string;
  text?: string;
  coin_symbol: string;
  engagement_score: number;
  sentiment_compound: number;
  created_at?: string;
};

type TooltipEntry = { name?: string; value?: number | string; color?: string };
const CustomTooltip = ({ active, payload, label }: { active?: boolean; payload?: TooltipEntry[]; label?: string }) => {
  if (!active || !payload) return null;
  return (
    <div className="glass-strong rounded-lg p-3 text-xs space-y-1">
      <div className="font-semibold text-foreground">{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color }}>{p.name}: {Number(p.value).toLocaleString()}</div>
      ))}
    </div>
  );
};

const limitByFilter: Record<string, number> = {
  "1h": 12,
  "6h": 24,
  "24h": 40,
  "7d": 80,
};

const Trends = () => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [timeFilter, setTimeFilter] = useState("24h");
  const [search, setSearch] = useState("");

  const { snapshot, tickCount } = useRealtime();
  const [coins, setCoins] = useState<CoinItem[]>([]);
  const [trendPoints, setTrendPoints] = useState<TrendPoint[]>([]);
  const [socialPosts, setSocialPosts] = useState<SocialPost[]>([]);
  const [fetchingSocial, setFetchingSocial] = useState(false);
  const [trainingModels, setTrainingModels] = useState(false);

  const handleFetchSocial = async () => {
    setFetchingSocial(true);
    try {
      const res = await postJson<{ fetched_twitter: number; fetched_reddit: number; inserted_db: number; warnings: string[] }, Record<string, boolean | number>>(
        "/social/fetch",
        { include_twitter: false, include_reddit: true, reddit_limit: 40, store_in_db: true, export_csv: false }
      );
      const updatedPosts = await fetchJson<SocialPost[]>("/social/posts?limit=500");
      setSocialPosts(updatedPosts);
      toast.success(`Fetched ${res.fetched_reddit} Reddit posts (${res.inserted_db} new saved)`);
    } catch {
      toast.error("Social fetch failed");
    } finally {
      setFetchingSocial(false);
    }
  };

  const handleTrainModels = async () => {
    setTrainingModels(true);
    try {
      await postJson<Record<string, unknown>, Record<string, never>>("/models/train-all", {});
      toast.success("All 6 ML models retrained and saved to ml_artifacts");
    } catch {
      toast.error("Model training failed");
    } finally {
      setTrainingModels(false);
    }
  };

  const selectedSymbol = useMemo(() => {
    const term = search.trim().toUpperCase();
    const list = snapshot?.trending?.length ? snapshot.trending : coins;
    if (term && list.length > 0) {
      const match = list.find(
        (c) => c.symbol.toUpperCase().includes(term) || c.name.toUpperCase().includes(term)
      );
      if (match) return match.symbol;
    }
    return list[0]?.symbol || "DOGE";
  }, [search, snapshot, coins]);

  useEffect(() => {
    let mounted = true;
    const limit = limitByFilter[timeFilter] || 40;

    const load = async () => {
      try {
        const [coinsRes, trendRes, socialRes] = await Promise.allSettled([
          fetchJson<CoinItem[]>("/dashboard/trending?limit=30"),
          fetchJson<TrendPoint[]>(`/dashboard/trend-chart?symbol=${encodeURIComponent(selectedSymbol)}&limit=${limit}`),
          fetchJson<SocialPost[]>("/social/posts?limit=500"),
        ]);

        if (!mounted) return;
        if (coinsRes.status === "fulfilled" && coinsRes.value.length > 0) {
          setCoins(coinsRes.value);
        }
        if (trendRes.status === "fulfilled" && trendRes.value.length > 0) {
          setTrendPoints(trendRes.value);
        }
        if (socialRes.status === "fulfilled") {
          setSocialPosts(socialRes.value);
        }
      } catch {
        // Keep existing state on transient error.
      }
    };

    void load();
    return () => {
      mounted = false;
    };
  }, [selectedSymbol, timeFilter, tickCount]);

  const activeCoins = useMemo(() => {
    const base = snapshot?.trending?.length ? snapshot.trending : coins;
    const term = search.trim().toLowerCase();
    if (!term) return base;
    return base.filter(
      (c) => c.symbol.toLowerCase().includes(term) || c.name.toLowerCase().includes(term)
    );
  }, [snapshot, coins, search]);

  const chartData = useMemo(() => {
    if (trendPoints.length === 0) {
      return [
        { time: "00:00", mentions: 140, sentiment: 62 },
        { time: "04:00", mentions: 185, sentiment: 66 },
        { time: "08:00", mentions: 260, sentiment: 71 },
        { time: "12:00", mentions: 390, sentiment: 64 },
        { time: "16:00", mentions: 470, sentiment: 58 },
        { time: "20:00", mentions: 350, sentiment: 67 },
      ];
    }
    return trendPoints
      .slice()
      .reverse()
      .map((point) => ({
        time: new Date(point.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        mentions: point.mentions,
        sentiment: point.sentiment,
      }));
  }, [trendPoints]);

  const platformData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of socialPosts) {
      const key = (post.source || "other").toLowerCase();
      const label = key === "twitter" ? "Twitter/X" : key.charAt(0).toUpperCase() + key.slice(1);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const items = Array.from(counts.entries()).map(([platform, posts]) => ({ platform, posts }));
    return items.length > 0 ? items : [{ platform: "No Posts Yet", posts: 0 }];
  }, [socialPosts]);

  const sentimentPie = useMemo(() => {
    let bullish = 0;
    let neutral = 0;
    let bearish = 0;
    for (const post of socialPosts) {
      if (post.sentiment_compound >= 0.05) bullish += 1;
      else if (post.sentiment_compound <= -0.05) bearish += 1;
      else neutral += 1;
    }
    const total = bullish + neutral + bearish;
    if (total === 0) {
      return [
        { name: "Bullish", value: 45, color: "hsl(142, 71%, 45%)" },
        { name: "Neutral", value: 30, color: "hsl(215, 20%, 55%)" },
        { name: "Bearish", value: 25, color: "hsl(0, 72%, 51%)" },
      ];
    }
    return [
      { name: "Bullish", value: Math.round((bullish / total) * 100), color: "hsl(142, 71%, 45%)" },
      { name: "Neutral", value: Math.round((neutral / total) * 100), color: "hsl(215, 20%, 55%)" },
      { name: "Bearish", value: Math.max(0, 100 - Math.round((bullish / total) * 100) - Math.round((neutral / total) * 100)), color: "hsl(0, 72%, 51%)" },
    ];
  }, [socialPosts]);

  const totalMentions = useMemo(() => {
    const chartSum = chartData.reduce((acc, item) => acc + item.mentions, 0);
    return chartSum + socialPosts.length;
  }, [chartData, socialPosts.length]);

  const avgSentiment = snapshot?.summary?.market_sentiment ?? (
    activeCoins.length
      ? Math.round(activeCoins.reduce((sum, c) => sum + c.sentiment_score, 0) / activeCoins.length)
      : 0
  );

  return (
    <div className="min-h-screen bg-background flex">
      <DashboardSidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        <TopBar search={search} onSearchChange={setSearch} timeFilter={timeFilter} onTimeFilterChange={setTimeFilter} onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)} />
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: "Total Signals", value: formatCompactNumber(totalMentions), sub: `${socialPosts.length} social posts`, icon: MessageSquare, color: "text-primary" },
              { label: "Tracked Coins", value: `${snapshot?.summary?.tracked_coins ?? activeCoins.length}`, sub: "Live DEX + DB", icon: Flame, color: "text-warning" },
              { label: "Avg Sentiment", value: `${Math.round(avgSentiment)}%`, sub: "Market mood", icon: Eye, color: "text-secondary" },
              { label: "Active Alerts", value: `${snapshot?.summary?.active_alerts ?? 0}`, sub: "Anomaly monitor", icon: AlertTriangle, color: "text-success" },
            ].map((s) => (
              <div key={s.label} className="metric-card group">
                <s.icon className={`w-5 h-5 ${s.color} mb-3`} />
                <div className="text-xs text-muted-foreground mb-1">{s.label}</div>
                <div className="flex items-baseline gap-2">
                  <span className={`text-2xl font-bold font-mono ${s.color}`}>{s.value}</span>
                  <span className="text-[11px] text-muted-foreground">{s.sub}</span>
                </div>
              </div>
            ))}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="glass rounded-2xl p-6 glow-border">
            <div className="flex items-center justify-between mb-6 flex-wrap gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">📈 Trend Overview ({selectedSymbol})</h3>
                <p className="text-xs text-muted-foreground mt-0.5">Live mentions & sentiment across {timeFilter}</p>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-primary" />Mentions</span>
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-secondary" />Sentiment</span>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="tMentions" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(217, 91%, 60%)" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="hsl(217, 91%, 60%)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="tSentiment" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(270, 70%, 60%)" stopOpacity={0.2} />
                    <stop offset="100%" stopColor="hsl(270, 70%, 60%)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(228, 12%, 16%)" />
                <XAxis dataKey="time" tick={{ fontSize: 11, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="mentions" name="Mentions" stroke="hsl(217, 91%, 60%)" fill="url(#tMentions)" strokeWidth={2} />
                <Area type="monotone" dataKey="sentiment" name="Sentiment" stroke="hsl(270, 70%, 60%)" fill="url(#tSentiment)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </motion.div>

          <div className="grid lg:grid-cols-2 gap-6">
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="glass rounded-2xl p-6 glow-border-secondary">
              <h3 className="text-sm font-semibold text-foreground mb-1">🌐 Platform Breakdown</h3>
              <p className="text-xs text-muted-foreground mb-5">Ingested social posts by source</p>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={platformData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(228, 12%, 16%)" />
                  <XAxis dataKey="platform" tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar dataKey="posts" name="Posts" fill="hsl(217, 91%, 60%)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </motion.div>

            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="glass rounded-2xl p-6 glow-border">
              <h3 className="text-sm font-semibold text-foreground mb-1">🧠 Sentiment Distribution</h3>
              <p className="text-xs text-muted-foreground mb-5">Live VADER sentiment split across social feed</p>
              <div className="flex items-center justify-center">
                <ResponsiveContainer width="100%" height={220}>
                  <PieChart>
                    <Pie data={sentimentPie} cx="50%" cy="50%" innerRadius={55} outerRadius={85} dataKey="value" stroke="none">
                      {sentimentPie.map((entry, i) => (
                        <Cell key={i} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<CustomTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex justify-center gap-6 mt-2">
                {sentimentPie.map((s) => (
                  <div key={s.name} className="flex items-center gap-2 text-xs">
                    <span className="w-2 h-2 rounded-full" style={{ background: s.color }} />
                    <span className="text-muted-foreground">{s.name} {s.value}%</span>
                  </div>
                ))}
              </div>
            </motion.div>
          </div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }} className="glass rounded-2xl p-6 glow-border">
            <h3 className="text-sm font-semibold text-foreground mb-1">🔥 Trending Coins</h3>
            <p className="text-xs text-muted-foreground mb-5">Live ranking by hype score and 24h momentum</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-3 px-2 text-muted-foreground font-medium">Coin</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Price</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">24h Change</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Hype Score</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Sentiment</th>
                  </tr>
                </thead>
                <tbody>
                  {activeCoins.map((coin) => {
                    const mood = coin.sentiment_score >= 60 ? "bullish" : coin.sentiment_score <= 42 ? "bearish" : "neutral";
                    return (
                      <tr key={coin.symbol} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                        <td className="py-3 px-2">
                          <Link to={`/coin/${coin.symbol}`} className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full gradient-primary flex items-center justify-center text-[10px] font-bold text-foreground glow-primary">
                              {coin.symbol[0]}
                            </div>
                            <div>
                              <div className="font-semibold text-foreground">{coin.name}</div>
                              <div className="text-muted-foreground font-mono">${coin.symbol}</div>
                            </div>
                          </Link>
                        </td>
                        <td className="text-right py-3 px-2 font-mono text-foreground">{formatPrice(coin.price)}</td>
                        <td className="text-right py-3 px-2">
                          <span className={`inline-flex items-center gap-1 font-mono ${coin.change_24h >= 0 ? "text-success" : "text-destructive"}`}>
                            {coin.change_24h >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                            {formatPercent(coin.change_24h)}
                          </span>
                        </td>
                        <td className="text-right py-3 px-2">
                          <div className="flex items-center justify-end gap-2">
                            <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className="h-full rounded-full bg-primary" style={{ width: `${coin.hype_score}%` }} />
                            </div>
                            <span className="font-mono text-foreground w-6 text-right">{coin.hype_score}</span>
                          </div>
                        </td>
                        <td className="text-right py-3 px-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            mood === "bullish" ? "bg-success/10 text-success" :
                            mood === "bearish" ? "bg-destructive/10 text-destructive" :
                            "bg-muted text-muted-foreground"
                          }`}>
                            {mood} ({coin.sentiment_score}%)
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="glass rounded-2xl p-6 glow-border-secondary">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h3 className="text-sm font-semibold text-foreground">💬 Live Social Feed & ML Controls</h3>
                <p className="text-xs text-muted-foreground mt-0.5">Ingest fresh crypto posts with VADER sentiment & retrain predictive models</p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={fetchingSocial} onClick={() => void handleFetchSocial()} className="h-8 text-xs gap-1.5">
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingSocial ? "animate-spin" : ""}`} />
                  {fetchingSocial ? "Fetching..." : "Fetch Live Social"}
                </Button>
                <Button size="sm" variant="outline" disabled={trainingModels} onClick={() => void handleTrainModels()} className="h-8 text-xs gap-1.5">
                  <BrainCircuit className="w-3.5 h-3.5 text-primary" />
                  {trainingModels ? "Training..." : "Retrain ML Models"}
                </Button>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-3 max-h-[340px] overflow-y-auto pr-1">
              {socialPosts.slice(0, 12).map((post, idx) => {
                const mood =
                  post.sentiment_compound >= 0.05
                    ? { label: "Bullish", cls: "bg-success/10 text-success" }
                    : post.sentiment_compound <= -0.05
                    ? { label: "Bearish", cls: "bg-destructive/10 text-destructive" }
                    : { label: "Neutral", cls: "bg-muted text-muted-foreground" };
                return (
                  <div key={post.post_id || idx} className="rounded-xl border border-border/60 bg-card/45 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-primary/15 text-primary font-semibold uppercase text-[9px]">{post.source}</span>
                        <span className="font-semibold text-foreground truncate">{post.author || "anon"}</span>
                        {post.coin_symbol && <span className="font-mono text-primary">${post.coin_symbol}</span>}
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-semibold ${mood.cls}`}>
                        {mood.label} ({post.sentiment_compound.toFixed(2)})
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">{post.text || post.context}</p>
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>Engagement: {post.engagement_score}</span>
                      <span>{post.created_at ? timeAgo(post.created_at) : "recent"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </main>
      </div>
    </div>
  );
};

export default Trends;
