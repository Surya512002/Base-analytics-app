import { test, expect } from "@playwright/test";

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";
const NVDA = "0xb20000000000000000000078ee7ce2fE4908108C";

// No soft skip: a stock opened by link must be treated as a stock. A deep link once marked it a coin,
// so the stock-only price box never showed.
test("a stock's chart link shows the Base vs stock market price box", async ({ page }) => {
  await page.goto(`${BASE}/trade?token=${NVDA}`, { waitUntil: "domcontentloaded" });
  const box = page.getByRole("region", { name: "NVDAc prices" });
  await expect(box).toBeVisible({ timeout: 30_000 });
  await expect(box).toContainText("US market");
  // The prices themselves sit in the legend above the chart, colour-matched to its lines.
  const legend = page.getByRole("list", { name: "Prices on the chart" });
  await expect(legend).toContainText("Price on Base");
  await expect(legend).toContainText(/Last close|Stock market/);
});

test("the swap box shows the price box once for a stock", async ({ page }) => {
  await page.goto(`${BASE}/swap?sell=eth&buy=${NVDA}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("region", { name: "NVDAc prices" })).toHaveCount(1, { timeout: 30_000 });
});
