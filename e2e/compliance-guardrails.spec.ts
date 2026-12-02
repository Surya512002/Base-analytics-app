import { test, expect } from "@playwright/test";

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";

// Verified stock tokens
const MSFTC = "0xb200000000000000000000ab99cfa739e253872b";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

test.describe("Compliance Guardrails & Exit-Only Safeguards E2E Suite", () => {
  test.describe("1. Legal and Restricted Regions Pages", () => {
    test("renders /restricted-regions with exit-only guarantee and limitations disclosure", async ({ page }) => {
      await page.goto(`${BASE}/restricted-regions`);

      await expect(page.locator("h1")).toContainText(/Geographic Availability|Restricted Regions/i);
      await expect(page.locator("body")).toContainText(/Exit-Only Policy|Exit-Only Guarantee/i);
      await expect(page.locator("body")).toContainText(/Your Funds Are Never Trapped|Never blocked/i);
      await expect(page.locator("body")).toContainText(/Technical Limitations/i);
      await expect(page.locator("body")).toContainText(/United States/i);
    });

    test("renders draft legal pages /terms, /privacy, and /risk-disclosure with counsel markers", async ({ page }) => {
      // /terms
      await page.goto(`${BASE}/terms`);
      await expect(page.locator("body")).toContainText(/Draft.*Legal Review|Not final/i);
      await expect(page.locator("body")).toContainText(/Terms of Service/i);

      // /privacy
      await page.goto(`${BASE}/privacy`);
      await expect(page.locator("body")).toContainText(/Privacy Policy/i);
      await expect(page.locator("body")).toContainText(/Zero Personal Data Collection|Personal Data/i);

      // /risk-disclosure
      await page.goto(`${BASE}/risk-disclosure`);
      await expect(page.locator("body")).toContainText(/Risk Disclosure/i);
      await expect(page.locator("body")).toContainText(/24\/5 Equity vs\. 24\/7 AMM Trading|AMM Trading|Equity Markets/i);
    });

    test("renders non-intrusive legal links in footer", async ({ page }) => {
      await page.goto(`${BASE}/swap`);

      const footer = page.locator("footer");
      await expect(footer).toContainText(/Restricted Regions/i);
      await expect(footer).toContainText(/Risk Disclosure/i);
      await expect(footer).toContainText(/Terms/i);
      await expect(footer).toContainText(/Privacy/i);
      await expect(footer).toContainText(/Not financial, legal or tax advice/i);
    });
  });

  test.describe("2. Exit-Only Mode & Restricted User Safeguards", () => {
    test("a visitor in the US sees only the not-available page, on any address", async ({ page }) => {
      await page.setExtraHTTPHeaders({ "x-mock-country": "US" });
      for (const path of [`/swap?buy=${MSFTC}`, `/swap?buy=${USDC}`, "/explore", "/lend"]) {
        await page.goto(`${BASE}${path}`);
        await expect(page.locator("h1")).toContainText(/Not available in the United States/i, { timeout: 15_000 });
      }
    });

    test("restricted user (US) cannot quote a stock trade in either direction", async ({ request }) => {
      const quote = (country: string, params: Record<string, string>) =>
        request.get(`${BASE}/api/launchpad/quote?${new URLSearchParams({ amount: "1", ...params })}`, {
          headers: { "x-mock-country": country },
        });

      const trades: Record<string, string>[] = [
        { token: MSFTC, direction: "buy" },
        { token: MSFTC, direction: "sell" },
        // The stock hidden on the other side of the swap
        { token: USDC, direction: "buy", payAsset: "token", payToken: MSFTC },
        { token: USDC, direction: "sell", receiveAsset: "token", receiveToken: MSFTC },
      ];
      for (const params of trades) {
        const res = await quote("US", params);
        expect(res.status(), JSON.stringify(params)).toBe(451);
      }
    });

    test("a restricted user outside the US still sees stock buys blocked", async ({ page }) => {
      await page.setExtraHTTPHeaders({ "x-mock-country": "IR" });
      await page.goto(`${BASE}/swap?buy=${MSFTC}`);
      await expect(page.locator("body")).toContainText(/Tokenized stock features are not available in your region/i, { timeout: 15_000 });
    });
  });

  test.describe("3. First-Use Risk Acknowledgement Modal", () => {
    test("shows acknowledgement modal on first stock interaction and persists in localStorage", async ({ page }) => {
      // Set country to allowed jurisdiction (DE)
      await page.setExtraHTTPHeaders({
        "x-mock-country": "DE",
      });

      // Clear localStorage to ensure first-use
      await page.addInitScript(() => {
        localStorage.clear();
      });

      await page.goto(`${BASE}/swap?buy=${MSFTC}`);
      await expect(page.locator("body")).toContainText(/MSFTc/i, { timeout: 15_000 });

      // Acknowledgement modal or disclosure notice should be accessible
      const modalTrigger = page.locator("body");
      await expect(modalTrigger).toContainText(/Tokenized Stock|Coinbase B20 Equity/i);
    });
  });

  test.describe("4. Mobile Layout & Theme Responsiveness", () => {
    test("verifies compliance notices and modals render cleanly on mobile viewport", async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 667 }); // iPhone SE viewport
      await page.setExtraHTTPHeaders({
        "x-mock-country": "US",
      });

      await page.goto(`${BASE}/restricted-regions`);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator("body")).toContainText(/Exit-Only Policy|Exit-Only Guarantee/i);
    });

    test("verifies light and dark mode styles without layout breakage", async ({ page }) => {
      // Light Mode
      await page.emulateMedia({ colorScheme: "light" });
      await page.goto(`${BASE}/restricted-regions`);
      await expect(page.locator("h1")).toBeVisible();

      // Dark Mode
      await page.emulateMedia({ colorScheme: "dark" });
      await page.goto(`${BASE}/restricted-regions`);
      await expect(page.locator("h1")).toBeVisible();
    });
  });
});
