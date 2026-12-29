import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, TrendingUp, Zap, ShieldAlert, Bell, BellRing, CheckCircle, Filter, Plus } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, LineChart, Line } from "recharts";
import DashboardSidebar from "@/components/dashboard/DashboardSidebar";
import TopBar from "@/components/dashboard/TopBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { fetchJson, getAuthToken, patchJson, postJson, putJson, timeAgo } from "@/lib/api";
import { isEmailAlertConfigured, sendAlertEmail } from "@/lib/emailAlerts";
import { useRealtime } from "@/lib/realtime";

type BackendAlert = {
  id: number;
  type: string;
  title: string;
  coin_symbol: string;
  message: string;
  severity: string;
  status: string;
  created_at: string;
};

const colorMap: Record<string, string> = {
  danger: "border-destructive/30 bg-destructive/5",
  warning: "border-warning/30 bg-warning/5",
  info: "border-primary/30 bg-primary/5",
};
const iconColorMap: Record<string, string> = {
  danger: "text-destructive",
  warning: "text-warning",
  info: "text-primary",
};
const statusColors: Record<string, string> = {
  active: "bg-destructive/10 text-destructive",
  investigating: "bg-warning/10 text-warning",
  resolved: "bg-success/10 text-success",
};

const severityToType = (severity: string) => {
  if (severity === "critical") return "danger";
  if (severity === "high" || severity === "medium") return "warning";
  return "info";
};

const getIcon = (type: string) => {
  if (type === "danger") return AlertTriangle;
  if (type === "warning") return TrendingUp;
  return Zap;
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

const Alerts = () => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [timeFilter, setTimeFilter] = useState("24h");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [alerts, setAlerts] = useState<BackendAlert[]>([]);
  const [emailSendingId, setEmailSendingId] = useState<number | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const [newCoin, setNewCoin] = useState("DOGE");
  const [newTitle, setNewTitle] = useState("");
  const [newMessage, setNewMessage] = useState("");
  const [newSeverity, setNewSeverity] = useState("high");
  const [creating, setCreating] = useState(false);

  const [prefsEmail, setPrefsEmail] = useState("");
  const [prefsSeverity, setPrefsSeverity] = useState("high");
  const [prefsEnabled, setPrefsEnabled] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const hasJwt = Boolean(getAuthToken());

  const { snapshot, tickCount } = useRealtime();

  useEffect(() => {
    if (!hasJwt) return;
    fetchJson<{ email_alerts_enabled: boolean; alert_email: string; min_severity: string }>("/auth/preferences")
      .then((prefs) => {
        setPrefsEnabled(prefs.email_alerts_enabled);
        setPrefsEmail(prefs.alert_email || "");
        setPrefsSeverity(prefs.min_severity || "high");
      })
      .catch(() => {});
  }, [hasJwt]);

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      await putJson("/auth/preferences", {
        email_alerts_enabled: prefsEnabled,
        alert_email: prefsEmail.trim(),
        min_severity: prefsSeverity,
      });
      toast.success("Alert notification preferences saved");
    } catch {
      toast.error("Failed to save alert preferences");
    } finally {
      setSavingPrefs(false);
    }
  };

  const loadAlerts = async () => {
    try {
      const payload = await fetchJson<BackendAlert[]>("/alerts?limit=100");
      setAlerts(payload);
    } catch {
      // Fallback to snapshot alerts if request fails.
    }
  };

  useEffect(() => {
    void loadAlerts();
  }, [tickCount]);

  const effectiveAlerts = useMemo(() => {
    if (alerts.length > 0) return alerts;
    return (snapshot?.alerts || []) as BackendAlert[];
  }, [alerts, snapshot]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return effectiveAlerts.filter((a) => {
      if (filter !== "all" && a.severity !== filter) return false;
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (
        term &&
        !a.coin_symbol.toLowerCase().includes(term) &&
        !a.title.toLowerCase().includes(term) &&
        !a.message.toLowerCase().includes(term)
      ) {
        return false;
      }
      return true;
    });
  }, [effectiveAlerts, filter, statusFilter, search]);

  const stats = useMemo(() => {
    const active = effectiveAlerts.filter((a) => a.status === "active").length;
    const critical = effectiveAlerts.filter((a) => a.severity === "critical" && a.status !== "resolved").length;
    const investigating = effectiveAlerts.filter((a) => a.status === "investigating").length;
    const resolved = effectiveAlerts.filter((a) => a.status === "resolved").length;
    return { active, critical, investigating, resolved };
  }, [effectiveAlerts]);

  const alertHistory = useMemo(() => {
    const buckets = new Map<string, { day: string; critical: number; warning: number; info: number }>();
    for (const alert of effectiveAlerts) {
      const d = new Date(alert.created_at);
      const day = d.toLocaleDateString([], { weekday: "short" });
      const row = buckets.get(day) || { day, critical: 0, warning: 0, info: 0 };
      if (alert.severity === "critical") row.critical += 1;
      else if (alert.severity === "high" || alert.severity === "medium") row.warning += 1;
      else row.info += 1;
      buckets.set(day, row);
    }
    return Array.from(buckets.values());
  }, [effectiveAlerts]);

  const riskTrend = useMemo(() => {
    const coins = snapshot?.trending || [];
    if (coins.length === 0) {
      return effectiveAlerts.slice(0, 8).reverse().map((a, idx) => ({
        time: `#${idx + 1}`,
        risk: a.severity === "critical" ? 88 : a.severity === "high" ? 68 : 35,
      }));
    }
    return coins.slice(0, 8).map((c) => ({
      time: c.symbol,
      risk: Math.max(5, 100 - c.trust_score),
    }));
  }, [snapshot, effectiveAlerts]);

  const handleStatusChange = async (alertId: number, nextStatus: string) => {
    setUpdatingId(alertId);
    try {
      const updated = await patchJson<BackendAlert, { status: string }>(`/alerts/${alertId}/status`, {
        status: nextStatus,
      });
      setAlerts((prev) => prev.map((item) => (item.id === alertId ? updated : item)));
      toast.success(`Alert #${alertId} marked as ${nextStatus}`);
    } catch {
      toast.error("Failed to update alert status");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCreateAlert = async () => {
    if (!newTitle.trim() || !newMessage.trim()) {
      toast.error("Provide both title and message");
      return;
    }
    setCreating(true);
    try {
      const created = await postJson<
        BackendAlert,
        { type: string; title: string; coin_symbol: string; message: string; severity: string; status: string }
      >("/alerts", {
        type: severityToType(newSeverity),
        title: newTitle.trim(),
        coin_symbol: newCoin.trim().toUpperCase() || "DOGE",
        message: newMessage.trim(),
        severity: newSeverity,
        status: "active",
      });
      setAlerts((prev) => [created, ...prev]);
      setNewTitle("");
      setNewMessage("");
      toast.success(`Live alert created for $${created.coin_symbol}`);
    } catch {
      toast.error("Failed to create alert");
    } finally {
      setCreating(false);
    }
  };

  const handleSendEmail = async (alert: BackendAlert) => {
    if (!isEmailAlertConfigured()) {
      toast.error("EmailJS is not configured. Add VITE_EMAILJS variables in your frontend env file.");
      return;
    }

    setEmailSendingId(alert.id);
    try {
      const response = await sendAlertEmail({
        title: alert.title,
        coin: `$${alert.coin_symbol}`,
        message: alert.message,
        severity: alert.severity,
        status: alert.status,
        time: timeAgo(alert.created_at),
      });
      toast.success(`Alert email sent for $${alert.coin_symbol} (${response.status}: ${response.text})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to send alert email.";
      toast.error(message);
    } finally {
      setEmailSendingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-background flex">
      <DashboardSidebar collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed(!sidebarCollapsed)} />
      <div className="flex-1 flex flex-col min-h-screen overflow-hidden">
        <TopBar search={search} onSearchChange={setSearch} timeFilter={timeFilter} onTimeFilterChange={setTimeFilter} onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)} />
        <main className="flex-1 overflow-y-auto p-6 space-y-6">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: "Active Alerts", value: String(stats.active), icon: Bell, color: "text-destructive" },
              { label: "Critical Open", value: String(stats.critical), icon: AlertTriangle, color: "text-destructive" },
              { label: "Investigating", value: String(stats.investigating), icon: ShieldAlert, color: "text-warning" },
              { label: "Resolved", value: String(stats.resolved), icon: CheckCircle, color: "text-success" },
            ].map((s) => (
              <div key={s.label} className="metric-card group">
                <s.icon className={`w-5 h-5 ${s.color} mb-3`} />
                <div className="text-xs text-muted-foreground mb-1">{s.label}</div>
                <span className={`text-2xl font-bold font-mono ${s.color}`}>{s.value}</span>
              </div>
            ))}
          </motion.div>

          <div className="grid lg:grid-cols-2 gap-6">
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="glass rounded-2xl p-6 glow-border">
              <h3 className="text-sm font-semibold text-foreground mb-1">📊 Alert History</h3>
              <p className="text-xs text-muted-foreground mb-5">Live alerts grouped by day and severity</p>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={alertHistory}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(228, 12%, 16%)" />
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Bar dataKey="critical" name="Critical" fill="hsl(0, 72%, 51%)" radius={[2, 2, 0, 0]} stackId="a" />
                  <Bar dataKey="warning" name="Warning" fill="hsl(38, 92%, 50%)" radius={[2, 2, 0, 0]} stackId="a" />
                  <Bar dataKey="info" name="Info" fill="hsl(217, 91%, 60%)" radius={[2, 2, 0, 0]} stackId="a" />
                </BarChart>
              </ResponsiveContainer>
            </motion.div>

            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="glass rounded-2xl p-6 glow-border-secondary">
              <h3 className="text-sm font-semibold text-foreground mb-1">⚠️ Coin Risk Profile</h3>
              <p className="text-xs text-muted-foreground mb-5">Live inverse trust score across top tracked coins</p>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={riskTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(228, 12%, 16%)" />
                  <XAxis dataKey="time" tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: "hsl(215, 20%, 55%)" }} axisLine={false} tickLine={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Line type="monotone" dataKey="risk" name="Risk" stroke="hsl(0, 72%, 51%)" strokeWidth={2} dot={{ fill: "hsl(0, 72%, 51%)", r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </motion.div>
          </div>

          {hasJwt && (
            <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-2xl p-5 border border-primary/20">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">Your Alert Notification Preferences</h3>
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefsEnabled}
                    onChange={(e) => setPrefsEnabled(e.target.checked)}
                    className="rounded border-border"
                  />
                  Enable Email Alerts
                </label>
              </div>
              <div className="grid md:grid-cols-[1fr_160px_auto] gap-3">
                <Input
                  value={prefsEmail}
                  onChange={(e) => setPrefsEmail(e.target.value)}
                  placeholder="Alert email address"
                  className="h-9 text-xs"
                />
                <select
                  value={prefsSeverity}
                  onChange={(e) => setPrefsSeverity(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  <option value="critical">Critical only</option>
                  <option value="high">High & Critical</option>
                  <option value="medium">Medium+</option>
                  <option value="low">All severities</option>
                </select>
                <Button size="sm" variant="outline" onClick={() => void handleSavePrefs()} disabled={savingPrefs} className="h-9 text-xs">
                  {savingPrefs ? "Saving..." : "Save Preferences"}
                </Button>
              </div>
            </motion.div>
          )}

          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-2xl p-5 border border-border/70">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">Broadcast New Live Alert</h3>
            </div>
            <div className="grid md:grid-cols-[110px_1fr_1.4fr_120px_auto] gap-3">
              <Input value={newCoin} onChange={(e) => setNewCoin(e.target.value)} placeholder="Symbol" className="h-9 text-xs font-mono" />
              <Input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Alert title (e.g. Whale Inflow)" className="h-9 text-xs" />
              <Input value={newMessage} onChange={(e) => setNewMessage(e.target.value)} placeholder="Alert message..." className="h-9 text-xs" />
              <select
                value={newSeverity}
                onChange={(e) => setNewSeverity(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <Button size="sm" onClick={() => void handleCreateAlert()} disabled={creating} className="h-9 gap-1.5 text-xs">
                <Plus className="w-3.5 h-3.5" />
                {creating ? "Posting..." : "Create"}
              </Button>
            </div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="glass rounded-2xl p-6 glow-border">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h3 className="text-sm font-semibold text-foreground">🚨 Live Alert Feed</h3>
                <p className="text-xs text-muted-foreground mt-0.5">Real-time risk monitoring & status workflow</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-3.5 h-3.5 text-muted-foreground" />
                {["all", "critical", "high", "medium", "low"].map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-semibold transition-all ${
                      filter === f ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {f.charAt(0).toUpperCase() + f.slice(1)}
                  </button>
                ))}
                <span className="text-border">|</span>
                {["all", "active", "investigating", "resolved"].map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md text-[10px] font-semibold transition-all ${
                      statusFilter === st ? "bg-secondary/20 text-secondary" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {st.charAt(0).toUpperCase() + st.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {filtered.map((a) => {
                const uiType = a.type || severityToType(a.severity);
                const Icon = getIcon(uiType);
                return (
                  <div
                    key={a.id}
                    className={`flex items-start gap-3 p-3 rounded-xl border transition-all duration-200 ${colorMap[uiType] || colorMap.info}`}
                  >
                    <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${iconColorMap[uiType] || iconColorMap.info}`} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center flex-wrap gap-2 mb-0.5">
                        <span className="text-xs font-semibold text-foreground">{a.title}</span>
                        <span className="text-[10px] font-mono text-muted-foreground">${a.coin_symbol}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold ${statusColors[a.status] || "bg-muted text-muted-foreground"}`}>{a.status}</span>
                        <span className="text-[10px] text-muted-foreground uppercase">{a.severity}</span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">{a.message}</p>
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <span className="text-[10px] text-muted-foreground whitespace-nowrap">{timeAgo(a.created_at)}</span>
                      <div className="flex items-center gap-1.5">
                        {a.status !== "investigating" && (
                          <button
                            onClick={() => void handleStatusChange(a.id, "investigating")}
                            disabled={updatingId === a.id}
                            className="rounded-md border border-warning/30 px-2 py-1 text-[10px] font-semibold text-warning hover:bg-warning/10 disabled:opacity-60"
                          >
                            Investigate
                          </button>
                        )}
                        {a.status !== "resolved" ? (
                          <button
                            onClick={() => void handleStatusChange(a.id, "resolved")}
                            disabled={updatingId === a.id}
                            className="rounded-md border border-success/30 px-2 py-1 text-[10px] font-semibold text-success hover:bg-success/10 disabled:opacity-60"
                          >
                            Resolve
                          </button>
                        ) : (
                          <button
                            onClick={() => void handleStatusChange(a.id, "active")}
                            disabled={updatingId === a.id}
                            className="rounded-md border border-border px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:text-foreground disabled:opacity-60"
                          >
                            Reopen
                          </button>
                        )}
                        <button
                          onClick={() => void handleSendEmail(a)}
                          disabled={emailSendingId === a.id}
                          className="inline-flex items-center gap-1 rounded-md border border-primary/30 px-2 py-1 text-[10px] font-semibold text-primary hover:bg-primary/10 disabled:opacity-60"
                        >
                          <BellRing className="w-3 h-3" />
                          {emailSendingId === a.id ? "..." : "Mail"}
                        </button>
                      </div>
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

export default Alerts;
