import { Link, useLocation, useNavigate } from "react-router-dom";
import { LayoutDashboard, TrendingUp, Bell, History, Radio, FileText, FlaskConical, ChevronLeft, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { clearEmailSession, loadEmailSession } from "@/lib/emailAuth";
import { clearWalletSession, loadWalletSession, shortenAddress } from "@/lib/walletAuth";

const navItems = [
  { icon: LayoutDashboard, label: "Dashboard", path: "/dashboard" },
  { icon: TrendingUp, label: "Trends", path: "/trends" },
  { icon: Bell, label: "Alerts", path: "/alerts" },
  { icon: History, label: "Replay", path: "/replay" },
  { icon: Radio, label: "Influence", path: "/influence" },
  { icon: FlaskConical, label: "Playground", path: "/playground" },
  { icon: FileText, label: "Report", path: "/report" },
];

interface Props {
  collapsed: boolean;
  onToggle: () => void;
}

const DashboardSidebar = ({ collapsed, onToggle }: Props) => {
  const location = useLocation();
  const navigate = useNavigate();

  const emailSession = loadEmailSession();
  const walletSession = loadWalletSession();
  const identityLabel = emailSession
    ? emailSession.email
    : walletSession
    ? shortenAddress(walletSession.address)
    : "Analyst";

  const handleSignOut = () => {
    clearEmailSession();
    clearWalletSession();
    navigate("/login", { replace: true });
  };

  return (
    <aside
      className={cn(
        "h-screen sticky top-0 flex flex-col border-r border-border bg-card transition-all duration-300",
        collapsed ? "w-16" : "w-56"
      )}
    >
      <div className="h-16 flex items-center px-4 border-b border-border">
        <Link to="/" className="flex items-center gap-2 overflow-hidden">
          <img
            src="/hypex_logo.png"
            alt="Hypex AI logo"
            className="w-10 h-10 rounded-lg object-contain flex-shrink-0 glow-primary"
          />
          {!collapsed && (
            <span className="text-sm font-bold text-foreground whitespace-nowrap">Hypex AI</span>
          )}
        </Link>
      </div>

      <nav className="flex-1 py-4 px-2 space-y-1">
        {navItems.map((item) => {
          const active = location.pathname === item.path;
          return (
            <Link
              key={item.label}
              to={item.path}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all duration-200",
                active
                  ? "bg-primary/10 text-primary glow-border"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              )}
            >
              <item.icon className="w-4 h-4 flex-shrink-0" />
              {!collapsed && <span>{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border p-2 space-y-1">
        {!collapsed && (
          <div className="px-3 py-1.5 text-[11px] text-muted-foreground truncate" title={identityLabel}>
            Signed in: <span className="text-foreground font-medium">{identityLabel}</span>
          </div>
        )}
        <button
          onClick={handleSignOut}
          title="Sign out"
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
        >
          <LogOut className="w-4 h-4 flex-shrink-0" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>

      <button
        onClick={onToggle}
        className="h-10 flex items-center justify-center border-t border-border text-muted-foreground hover:text-foreground transition-colors"
      >
        <ChevronLeft className={cn("w-4 h-4 transition-transform", collapsed && "rotate-180")} />
      </button>
    </aside>
  );
};

export default DashboardSidebar;
