import { describe, expect, it } from "vitest";
import { formatCompactNumber, formatPercent, formatPrice, getWebSocketUrl } from "@/lib/api";

describe("api and realtime helpers", () => {
  it("formats prices and percentages cleanly", () => {
    expect(formatPrice(0.000012)).toBe("$0.000012");
    expect(formatPrice(0.1823)).toBe("$0.1823");
    expect(formatPercent(12.345)).toBe("+12.35%");
    expect(formatPercent(-4.2)).toBe("-4.20%");
    expect(formatCompactNumber(1_500_000)).toBe("1.5M");
  });

  it("derives websocket URL from API_BASE_URL", () => {
    const wsUrl = getWebSocketUrl("/ws/live");
    expect(wsUrl.startsWith("ws://") || wsUrl.startsWith("wss://")).toBe(true);
    expect(wsUrl.endsWith("/api/v1/ws/live")).toBe(true);
  });
});
