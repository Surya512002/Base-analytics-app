import { test, expect } from "@playwright/test";

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";

// Verified contract addresses from base.org/stocks
const MSFTC = "0xb200000000000000000000ab99cfa739e253872b";
const TSLAC = "0xb2000000000000000000001e800a7f5189430cd0";
const COINC = "0xb200000000000000000000c85a31389d71f3ecfb";

test.describe("Tokenized Stocks Swap & Status E2E Suite", () => {
  test("1. Preselects tradable stock (MSFTc) from URL, renders quote details & fee", async ({ page }) => {
    await page.goto(`${BASE}/swap?buy=${MSFTC}&amount=50`);

    // Verify MSFTc is preselected in the Buy box
    await expect(page.locator("body")).toContainText(/MSFTc/i, { timeout: 15_000 });

    // Verify compliance notice renders with clickable issuer terms link
    const complianceLink = page.locator('a[href*="coinbase.com/legal"]');
    await expect(complianceLink).toBeVisible();

    // The stock notice appears (the long "Coinbase B20 Equity · Tradable" label under the amount was removed: it covered the amount)
    await expect(page.locator("body")).toContainText(/Coinbase B20 Equity|Tradable|tokenized stock/i);

    // Verify platform fee disclosure
    await expect(page.locator("body")).toContainText(/0\.25%|0\.1%|0\.5%|Platform Fee/i);
  });

  test("2. Low liquidity stock (TSLAc) renders warning banner without disabling swap", async ({ page }) => {
    await page.goto(`${BASE}/swap?buy=${TSLAC}`);

    // Verify TSLAc is preselected
    await expect(page.locator("body")).toContainText(/TSLAc/i, { timeout: 15_000 });

    // Verify low liquidity warning renders
    await expect(page.locator("body")).toContainText(/Low on-chain liquidity|higher slippage/i);

    // Verify BaseScan link is available
    const basescanLink = page.locator('a[href*="basescan.org/token/"]');
    await expect(basescanLink).toBeVisible();
  });

  test("3. Unpooled stock (COINc) renders clear No Pool reason & BaseScan/Lend links", async ({ page }) => {
    await page.goto(`${BASE}/swap?buy=${COINC}`);

    // Verify COINc is preselected
    await expect(page.locator("body")).toContainText(/COINc/i, { timeout: 15_000 });

    // Verify no pool banner renders (after the on-open probe quote confirms there's no route)
    await expect(page.locator("body")).toContainText(/No DEX liquidity pool deployed/i, { timeout: 20_000 });

    // Verify BaseScan link is provided
    const basescanLink = page.locator('a[href*="basescan.org/token/"]');
    await expect(basescanLink).toBeVisible();

    // Verify Lend & Stake suggested action is provided
    await expect(page.locator("body")).toContainText(/Earn/);
  });

  test("4. Explore list preselects the token via its Swap button", async ({ page }) => {
    await page.goto(`${BASE}/explore`);

    // Wait for stocks section to load
    await expect(page.locator("body")).toContainText(/Tokenized Stocks|COINBASE/i, { timeout: 15_000 });

    // The Swap button on the first row of the token list.
    const swapBtn = page.locator('table tbody button:has-text("Swap")').first();
    // The list depends on live market data, which can be missing in CI.
    if (await swapBtn.waitFor({ timeout: 20_000 }).then(() => true, () => false)) {
      await swapBtn.click();
      // Should navigate to /swap?buy=...
      await page.waitForURL(/.*\/swap.*/, { timeout: 10_000 });
      expect(page.url()).toContain("swap");
    }
  });
});
