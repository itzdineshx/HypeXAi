import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar } from "recharts";
import { Users, Zap, TrendingUp, Eye } from "lucide-react";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import TopBar from "@/components/dashboard/TopBar";
import InfluenceRadar from "@/components/dashboard/InfluenceRadar";
import { fetchJson, formatCompactNumber } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";

type Influencer = {
  handle: string;
  name: string;
  followers: number;
  trust_score: number;
  impact_score: number;
  posts_24h: number;
  category: string;
};

type InfluenceMetric = {
  influencer_handle: string;
  metric: string;
  value: number;
};

type ActivityBucket = {
  hour: string;
  posts: number;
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

const Influence = () => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [timeFilter, setTimeFilter] = useState("24h");
  const [search, setSearch] = useState("");
  const { tickCount } = useRealtime();

  const [influencers, setInfluencers] = useState<Influencer[]>([]);
  const [metrics, setMetrics] = useState<InfluenceMetric[]>([]);
  const [activityData, setActivityData] = useState<ActivityBucket[]>([]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const [infRes, metRes, actRes] = await Promise.allSettled([
          fetchJson<Influencer[]>("/influence/top?limit=30"),
          fetchJson<InfluenceMetric[]>("/influence/metrics"),
          fetchJson<ActivityBucket[]>("/influence/activity"),
        ]);
        if (!mounted) return;
        if (infRes.status === "fulfilled") setInfluencers(infRes.value);
        if (metRes.status === "fulfilled") setMetrics(metRes.value);
        if (actRes.status === "fulfilled") setActivityData(actRes.value);
      } catch {
        // Keep last state on transient error.
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [tickCount]);

  const filteredInfluencers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return influencers;
    return influencers.filter(
      (i) =>
        i.handle.toLowerCase().includes(term) ||
        i.name.toLowerCase().includes(term) ||
        i.category.toLowerCase().includes(term)
    );
  }, [influencers, search]);

  const top3 = useMemo(() => influencers.slice(0, 3), [influencers]);

  const radarData = useMemo(() => {
    if (top3.length === 0) return [];
    const lookup = new Map<string, Record<string, number>>();
    for (const m of metrics) {
      const existing = lookup.get(m.influencer_handle) || {};
      existing[m.metric] = m.value;
      lookup.set(m.influencer_handle, existing);
    }

    const axes = [
      { key: "reach", label: "Reach" },
      { key: "trust", label: "Trust" },
      { key: "activity", label: "Activity" },
      { key: "impact", label: "Impact" },
      { key: "consistency", label: "Consistency" },
    ];

    return axes.map((axis) => {
      const row: Record<string, string | number> = { metric: axis.label };
      for (const inf of top3) {
        const m = lookup.get(inf.handle) || {};
        if (axis.key === "impact") row[inf.handle] = inf.impact_score;
        else if (axis.key === "consistency") row[inf.handle] = Math.round((inf.trust_score + inf.impact_score) / 2);
        else row[inf.handle] = m[axis.key] ?? inf.trust_score;
      }
      return row;
    });
  }, [top3, metrics]);

  const avgImpact = influencers.length
    ? Math.round(influencers.reduce((s, i) => s + i.impact_score, 0) / influencers.length)
    : 0;
  const totalPosts = influencers.reduce((s, i) => s + i.posts_24h, 0);
  const watchCount = influencers.filter((i) => i.trust_score < 45).length;

  return (
    <div className="min-h-screen bg-background flex">
      <DashboardSidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        <TopBar search={search} onSearchChange={setSearch} timeFilter={timeFilter} onTimeFilterChange={setTimeFilter} onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)} />
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: "Tracked Influencers", value: String(influencers.length), icon: Users, color: "text-primary" },
              { label: "Avg Impact Score", value: String(avgImpact), icon: Zap, color: "text-secondary" },
              { label: "24h Social Posts", value: String(totalPosts), icon: TrendingUp, color: "text-success" },
              { label: "High-Risk Watch", value: String(watchCount), icon: Eye, color: "text-destructive" },
            ].map((s) => (
              <div key={s.label} className="metric-card group">
                <s.icon className={`w-5 h-5 ${s.color} mb-3`} />
                <div className="text-xs text-muted-foreground mb-1">{s.label}</div>
                <span className={`text-2xl font-bold font-mono ${s.color}`}>{s.value}</span>
              </div>
            ))}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
            <InfluenceRadar />
          </motion.div>

          <div className="grid lg:grid-cols-2 gap-6">
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="glass rounded-2xl p-6 glow-border">
              <h3 className="text-sm font-semibold text-foreground mb-1">🎯 Influencer Comparison</h3>
              <p className="text-xs text-muted-foreground mb-5">Top 3 influencers from live database</p>
              {radarData.length > 0 ? (
                <ResponsiveContainer width="100%" height={260}>
                  <RadarChart data={radarData}>
                    <PolarGrid stroke="hsl(228, 12%, 20%)" />
                    <PolarAngleAxis dataKey="metric" tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} />
                    <PolarRadiusAxis tick={false} axisLine={false} domain={[0, 100]} />
                    {top3[0] && (
                      <Radar name={top3[0].handle} dataKey={top3[0].handle} stroke="hsl(217, 91%, 60%)" fill="hsl(217, 91%, 60%)" fillOpacity={0.15} strokeWidth={2} />
                    )}
                    {top3[1] && (
                      <Radar name={top3[1].handle} dataKey={top3[1].handle} stroke="hsl(270, 70%, 60%)" fill="hsl(270, 70%, 60%)" fillOpacity={0.1} strokeWidth={2} />
                    )}
                    {top3[2] && (
                      <Radar name={top3[2].handle} dataKey={top3[2].handle} stroke="hsl(142, 71%, 45%)" fill="hsl(142, 71%, 45%)" fillOpacity={0.1} strokeWidth={2} />
                    )}
                    <Tooltip content={<CustomTooltip />} />
                  </RadarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-[260px] flex items-center justify-center text-xs text-muted-foreground">
                  Loading influencer comparison...
                </div>
              )}
              <div className="flex justify-center gap-6 mt-2">
                {top3.map((inf, idx) => (
                  <div key={inf.handle} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={`w-2 h-2 rounded-full ${idx === 0 ? "bg-primary" : idx === 1 ? "bg-secondary" : "bg-success"}`} />
                    @{inf.handle}
                  </div>
                ))}
              </div>
            </motion.div>

            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 }} className="glass rounded-2xl p-6 glow-border-secondary">
              <h3 className="text-sm font-semibold text-foreground mb-1">🕐 Activity Timeline</h3>
              <p className="text-xs text-muted-foreground mb-5">Social feed posting distribution by 4-hour UTC window</p>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={activityData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(228, 12%, 16%)" />
                  <XAxis dataKey="hour" tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar dataKey="posts" name="Posts" fill="hsl(270, 70%, 60%)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </motion.div>
          </div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="glass rounded-2xl p-6 glow-border">
            <h3 className="text-sm font-semibold text-foreground mb-1">🏆 Influencer Leaderboard</h3>
            <p className="text-xs text-muted-foreground mb-5">Ranked by live impact score</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-3 px-2 text-muted-foreground font-medium">#</th>
                    <th className="text-left py-3 px-2 text-muted-foreground font-medium">Influencer</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Score</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Posts (24h)</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Followers</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Trust</th>
                    <th className="text-right py-3 px-2 text-muted-foreground font-medium">Impact</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredInfluencers.map((inf, i) => {
                    const impactLabel = inf.impact_score >= 90 ? "Very High" : inf.impact_score >= 75 ? "High" : "Medium";
                    return (
                      <tr key={inf.handle} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                        <td className="py-3 px-2 font-mono text-muted-foreground">{i + 1}</td>
                        <td className="py-3 px-2">
                          <div className="flex items-center gap-2">
                            <div className="w-7 h-7 rounded-full gradient-primary flex items-center justify-center text-[10px] font-bold text-foreground">{inf.handle[0]}</div>
                            <div>
                              <div className="font-semibold text-foreground">@{inf.handle}</div>
                              <div className="text-[10px] text-muted-foreground">{inf.category}</div>
                            </div>
                          </div>
                        </td>
                        <td className="text-right py-3 px-2 font-mono text-primary">{inf.impact_score}</td>
                        <td className="text-right py-3 px-2 font-mono text-foreground">{inf.posts_24h}</td>
                        <td className="text-right py-3 px-2 font-mono text-foreground">{formatCompactNumber(inf.followers)}</td>
                        <td className="text-right py-3 px-2">
                          <div className="flex items-center justify-end gap-2">
                            <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className="h-full rounded-full bg-success" style={{ width: `${inf.trust_score}%` }} />
                            </div>
                            <span className="font-mono text-foreground w-5 text-right">{inf.trust_score}</span>
                          </div>
                        </td>
                        <td className="text-right py-3 px-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            impactLabel === "Very High" ? "bg-primary/10 text-primary" : impactLabel === "High" ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
                          }`}>{impactLabel}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </motion.div>
        </main>
      </div>
    </div>
  );
};

export default Influence;
