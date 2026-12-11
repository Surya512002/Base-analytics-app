import { afterEach, describe, expect, it, vi } from "vitest";
import { blockForUnitedStates as block } from "@/lib/compliance/us-block";

const us = { country: "US" };

afterEach(() => {
  delete process.env.COMPLIANCE_BLOCK_US;
  vi.unstubAllEnvs();
});

describe("blocking the United States", () => {
  it("blocks every page and API for a US visitor", () => {
    for (const p of ["/", "/swap", "/trade", "/explore", "/explore/token/0xabc", "/lend", "/profile", "/redeem", "/drops", "/pay/0x123", "/launch"]) {
      expect(block({ ...us, pathname: p }), p).toBe("page");
    }
    for (const p of ["/api/stocks", "/api/launchpad/quote", "/api/wallet-holdings", "/api/voucher/prepare-create", "/api/plans/rules"]) {
      expect(block({ ...us, pathname: p }), p).toBe("api");
    }
  });

  it("lets everyone else in, and does nothing when the country is unknown", () => {
    for (const country of ["IN", "GB", "DE", null, "UNKNOWN"]) expect(block({ country, pathname: "/swap" })).toBeNull();
  });

  it("keeps the explanation, legal pages, health check and preview files reachable", () => {
    for (const p of ["/not-available", "/terms", "/privacy", "/risk-disclosure", "/restricted-regions", "/docs", "/api/health", "/robots.txt", "/sitemap.xml", "/opengraph-image", "/twitter-image", "/.well-known/farcaster.json", "/icon.png", "/apple-icon.png", "/logo-1024.png", "/splash.png", "/favicon-32x32.png", "/manifest.json"]) {
      expect(block({ ...us, pathname: p }), p).toBeNull();
    }
  });

  it("opens only the exact picture files, not pages that start with their names", () => {
    for (const p of ["/icon.png/x", "/splash.png.html", "/logo-1024.pngx", "/icons", "/swap?x=/icon.png"]) expect(block({ ...us, pathname: p }), p).toBe("page");
  });

  it("lets our own services through only with one of our server secrets", () => {
    for (const name of ["CRON_SECRET", "KEEPER_RULES_TOKEN", "BASE_NOTIFICATIONS_ADMIN_SECRET", "MCP_API_KEY"]) {
      vi.stubEnv(name, `secret-${name}`);
      expect(block({ ...us, pathname: "/api/plans/rules", authorization: `Bearer secret-${name}` }), name).toBeNull();
    }
    for (const authorization of ["Bearer x", "Bearer ", "Bearer undefined", "Basic secret-CRON_SECRET", "secret-CRON_SECRET"]) {
      for (const pathname of ["/api/mcp", "/api/stocks", "/api/voucher/prepare-create"]) {
        expect(block({ ...us, pathname, authorization }), `${pathname} ${authorization}`).toBe("api");
      }
    }
  });

  it("lets the live-check key read a quote, a price or the status, and nothing else", () => {
    vi.stubEnv("LIVE_CHECK_TOKEN", "live-key");
    const auth = "Bearer live-key";
    for (const pathname of ["/api/launchpad/quote", "/api/launchpad/status", "/api/launchpad/token/0xb20000000000000000000078ee7ce2fE4908108C"]) {
      expect(block({ ...us, pathname, authorization: auth, method: "GET" }), pathname).toBeNull();
      expect(block({ ...us, pathname, authorization: auth, method: "POST" }), `POST ${pathname}`).toBe("api");
    }
    for (const pathname of ["/api/plans/rules", "/api/voucher/prepare-create", "/api/stocks", "/api/mcp", "/api/launchpad/token/0xabc/extra", "/api/launchpad/quote/x"]) {
      expect(block({ ...us, pathname, authorization: auth, method: "GET" }), pathname).toBe("api");
    }
    expect(block({ ...us, pathname: "/swap", authorization: auth, method: "GET" })).toBe("page");
    expect(block({ ...us, pathname: "/api/launchpad/quote", authorization: "Bearer other", method: "GET" })).toBe("api");
  });

  it("lets no Bearer token through when no secret is configured", () => {
    for (const name of ["CRON_SECRET", "KEEPER_RULES_TOKEN", "BASE_NOTIFICATIONS_ADMIN_SECRET", "MCP_API_KEY", "LIVE_CHECK_TOKEN"]) vi.stubEnv(name, "");
    expect(block({ ...us, pathname: "/api/mcp", authorization: "Bearer x" })).toBe("api");
  });

  it("lets link-preview and search crawlers read pages, but not call APIs", () => {
    expect(block({ ...us, pathname: "/swap", userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1)" })).toBeNull();
    expect(block({ ...us, pathname: "/", userAgent: "Twitterbot/1.0" })).toBeNull();
    expect(block({ ...us, pathname: "/api/stocks", userAgent: "Googlebot/2.1" })).toBe("api");
    // Share images too, so posts on X show their preview; everyone else still gets the block.
    expect(block({ ...us, pathname: "/api/og", userAgent: "Twitterbot/1.0" })).toBeNull();
    expect(block({ ...us, pathname: "/api/og", userAgent: "Mozilla/5.0 Chrome/120" })).toBe("api");
    expect(block({ ...us, pathname: "/api/og/x", userAgent: "Twitterbot/1.0" })).toBe("api");
    expect(block({ ...us, pathname: "/swap", userAgent: "Mozilla/5.0 Chrome/120" })).toBe("page");
  });

  it("blocks a US visitor inside a Farcaster client, whatever its user agent says", () => {
    for (const userAgent of ["Warpcast/1.0 Mobile", "Mozilla/5.0 Farcaster/2.0", "Warpcast"]) {
      expect(block({ ...us, pathname: "/swap", userAgent })).toBe("page");
      expect(block({ ...us, pathname: "/api/stocks", userAgent })).toBe("api");
    }
  });

  it("can be switched off for an emergency or a test", () => {
    process.env.COMPLIANCE_BLOCK_US = "false";
    expect(block({ ...us, pathname: "/swap" })).toBeNull();
  });
});
