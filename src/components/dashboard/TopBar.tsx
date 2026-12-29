import { Search, Menu, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRealtime } from "@/lib/realtime";

interface Props {
  search: string;
  onSearchChange: (val: string) => void;
  timeFilter: string;
  onTimeFilterChange: (val: string) => void;
  onToggleSidebar: () => void;
}

const timeOptions = ["1h", "6h", "24h", "7d"];

const statusStyles = {
  connected: { label: "LIVE WS", dot: "bg-success animate-pulse", text: "text-success" },
  polling: { label: "LIVE POLL", dot: "bg-primary animate-pulse", text: "text-primary" },
  reconnecting: { label: "SYNCING", dot: "bg-warning animate-pulse", text: "text-warning" },
  offline: { label: "OFFLINE", dot: "bg-destructive", text: "text-destructive" },
} as const;

const TopBar = ({ search, onSearchChange, timeFilter, onTimeFilterChange, onToggleSidebar }: Props) => {
  const { status, isRefreshing, lastUpdatedAt, refreshNow } = useRealtime();
  const badge = statusStyles[status];
  const timeLabel = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "--:--:--";

  return (
    <header className="h-14 border-b border-border glass-strong flex items-center px-4 gap-3 sticky top-0 z-30">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onToggleSidebar}>
        <Menu className="w-4 h-4" />
      </Button>

      <div className="flex-1 flex items-center gap-2 max-w-sm">
        <Search className="w-4 h-4 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search coin (e.g. DOGE, PEPE)..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className="bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none flex-1"
        />
      </div>

      <div className="ml-auto flex items-center gap-2.5">
        <div
          className="hidden sm:flex items-center gap-2 rounded-lg border border-border/70 bg-card/60 px-2.5 py-1 text-[11px]"
          title={`Stream status: ${badge.label} • Last sync: ${timeLabel}`}
        >
          {status === "offline" ? (
            <WifiOff className="w-3 h-3 text-destructive" />
          ) : (
            <Wifi className={`w-3 h-3 ${badge.text}`} />
          )}
          <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
          <span className={`font-semibold ${badge.text}`}>{badge.label}</span>
          <span className="text-muted-foreground font-mono hidden md:inline">{timeLabel}</span>
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => void refreshNow(false)}
          disabled={isRefreshing}
          className="h-8 px-2.5 text-xs gap-1.5 border border-border/60"
          title="Sync live DEX prices and signals now"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin text-primary" : ""}`} />
          <span className="hidden md:inline">{isRefreshing ? "Syncing..." : "Sync"}</span>
        </Button>

        <div className="flex items-center gap-1 glass rounded-lg p-1">
          {timeOptions.map((t) => (
            <button
              key={t}
              onClick={() => onTimeFilterChange(t)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                timeFilter === t
                  ? "gradient-primary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
};

export default TopBar;
