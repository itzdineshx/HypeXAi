import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RealtimeProvider } from "@/lib/realtime";
import RequireWalletAuth from "./components/RequireWalletAuth.tsx";

const Index = lazy(() => import("./pages/Index.tsx"));
const Login = lazy(() => import("./pages/Login.tsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.tsx"));
const CoinDetail = lazy(() => import("./pages/CoinDetail.tsx"));
const Trends = lazy(() => import("./pages/Trends.tsx"));
const Alerts = lazy(() => import("./pages/Alerts.tsx"));
const Replay = lazy(() => import("./pages/Replay.tsx"));
const Influence = lazy(() => import("./pages/Influence.tsx"));
const Report = lazy(() => import("./pages/Report.tsx"));
const Playground = lazy(() => import("./pages/Playground.tsx"));
const NotFound = lazy(() => import("./pages/NotFound.tsx"));

const queryClient = new QueryClient();

const RouteFallback = () => (
  <div className="min-h-screen bg-background gradient-bg-subtle flex items-center justify-center">
    <div className="glass rounded-xl px-5 py-3 text-xs text-muted-foreground">
      Loading HypeX AI module...
    </div>
  </div>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <RealtimeProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/login" element={<Login />} />

              <Route element={<RequireWalletAuth />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/trends" element={<Trends />} />
                <Route path="/alerts" element={<Alerts />} />
                <Route path="/replay" element={<Replay />} />
                <Route path="/influence" element={<Influence />} />
                <Route path="/playground" element={<Playground />} />
                <Route path="/report" element={<Report />} />
                <Route path="/coin/:coinId" element={<CoinDetail />} />
              </Route>

              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </TooltipProvider>
    </RealtimeProvider>
  </QueryClientProvider>
);

export default App;
