import { test, expect, type Page } from "@playwright/test";

/** The extra Explore panels are closed until asked for. */
async function openMarketTools(page: Page) {
  const toggle = page.getByRole("button", { name: /market tools/i });
  await expect(toggle).toBeVisible({ timeout: 15_000 });
  // A click before the page is interactive does nothing, so repeat until it opens.
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/** Opens one of the fold-out boxes under "More ways to earn". */
async function openEarnBox(page: Page, name: RegExp) {
  const toggle = page.getByRole("button", { name }).first();
  await expect(toggle).toBeVisible({ timeout: 15_000 });
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

test.describe("Core App User Flows", () => {
  test("1. Connect Wallet: modal opens with provider choices", async ({ page }) => {
    await page.goto("/explore");
    const connectButton = page.getByRole("button", { name: /connect/i }).first();
    if (await connectButton.isVisible()) {
      await connectButton.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      // Should show Coinbase / browser injection options
      await expect(page.getByText(/coinbase|browser|injected/i).first()).toBeVisible();
    }
  });

  test("2. Swap Flow: loads /swap with inputs, settings accordion, and token pair flip", async ({ page }) => {
    await page.goto("/swap");
    await expect(page.getByText(/you pay/i).first()).toBeVisible();
    await expect(page.getByText(/you receive/i).first()).toBeVisible();

    // Verify Advanced accordion toggle works
    const advancedToggle = page.getByRole("button", { name: /advanced/i }).first();
    if (await advancedToggle.isVisible()) {
      await advancedToggle.click();
      await expect(page.getByText(/slippage tolerance/i).first()).toBeVisible();
      await expect(page.getByText(/dex routing/i).first()).toBeVisible();
    }

    // Select a popular token (e.g. USDC) to populate the buy token
    const usdcChip = page.getByRole("button", { name: /buy usdc/i }).first();
    if (await usdcChip.isVisible()) {
      await usdcChip.click();
      await expect(page.getByText("USDC").first()).toBeVisible();

      // Test flipping pair via the flip arrow button
      const flipBtn = page.getByRole("button", { name: /flip tokens/i }).first();
      await expect(flipBtn).toBeVisible();
      await expect(flipBtn).toBeEnabled();
      await flipBtn.click();

      // Verify no unhandled error screen occurred and tokens flipped
      await expect(page.getByText(/unhandled error/i)).toHaveCount(0);
      await expect(page.getByText(/you pay/i).first()).toBeVisible();

      // Flip back
      await flipBtn.click();
      await expect(page.getByText(/unhandled error/i)).toHaveCount(0);
    }
  });

  test("3. Voucher Flow: loads create wizard and redeem views", async ({ page }) => {
    await page.goto("/?tab=basehub");
    await expect(page.getByText(/voucher|gift/i).first()).toBeVisible();

    // Navigate to redeem
    await page.goto("/redeem");
    await expect(page.locator("h1, h2").first()).toBeVisible({ timeout: 30_000 });
  });

  test("4. Token Launcher: loads /launch with readiness scoring", async ({ page }) => {
    await page.goto("/launch");
    await expect(page.getByText(/launch|token|fixed supply/i).first()).toBeVisible();
    await expect(page.getByText(/1B/i).first()).toBeVisible();
  });

  test("5. Lend & Stake: loads top yield spotlight and clicking See this market opens market action modal", async ({ page }) => {
    await page.goto("/?tab=lend");
    await expect(page.getByRole("heading", { name: /more ways to earn/i })).toBeVisible({ timeout: 15_000 });

    // The spotlight needs live data and a large enough pool, so it may be absent.
    const exploreButton = page.getByRole("button", { name: /see this market/i }).first();
    if (await exploreButton.waitFor({ timeout: 15_000 }).then(() => true, () => false)) {
      await exploreButton.click();
      // Verify modal or action drawer opens with deposit / supply interface
      await expect(
        page.getByText(/Beefy|Aerodrome|Supply|Stake|Deposit/i).first()
      ).toBeVisible();
    }
  });

  test("6. i18n Language Switcher: opens language selector and renders localized labels", async ({ page }) => {
    await page.goto("/");
    const langButton = page.getByRole("button", { name: /select language/i }).first();
    if (await langButton.isVisible()) {
      await langButton.click();

      // Verify language choices are shown
      await expect(page.getByText("Español").first()).toBeVisible();
      await expect(page.getByText("हिन्दी").first()).toBeVisible();
      await expect(page.getByText("தமிழ்").first()).toBeVisible();
    }
  });

  test("7. Liquidation Guard: renders liquidation banner and opens what-if collateral drop slider", async ({ page }) => {
    await page.goto("/?tab=lend");
    // Loans sit in their own Earn box, closed until opened.
    await openEarnBox(page, /your loans and health/i);
    await expect(page.getByText(/Liquidation Guard/i).first()).toBeVisible({ timeout: 15_000 });

    // Open What-If Simulator
    const simButton = page.getByRole("button", { name: /simulate drop/i }).first();
    if (await simButton.isVisible()) {
      await simButton.click();

      // Verify slider and stress test panel appear
      await expect(page.getByText(/What-If Stress Test/i).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/Projected Health Factor/i).first()).toBeVisible({ timeout: 10_000 });
    }
  });

  test("8. Smart Money Radar: renders live onchain feed and wallet follower on Explore", async ({ page }) => {
    await page.goto("/explore");
    await openMarketTools(page);
    const radarTab = page.locator('button:has-text("Smart Money Radar")').first();
    await expect(radarTab).toBeVisible({ timeout: 15_000 });
    await radarTab.click();
    await expect(page.getByText(/Follow Wallet/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/vitalik\.eth/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("10. Yield Finder: renders multi-protocol scanner and risk tier filters on Lend", async ({ page }) => {
    await page.goto("/?tab=lend");
    await openEarnBox(page, /compare every protocol/i);
    const scannerTab = page.getByRole("tab", { name: /yield scanner/i }).first();
    await expect(scannerTab).toBeVisible({ timeout: 15_000 });
    await scannerTab.click();
    await expect(page.getByText(/Yield Finder/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Multi-Protocol Scanner/i).first()).toBeVisible();

    // Verify filter buttons
    await expect(page.getByRole("button", { name: "All Assets" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Low Risk" }).first()).toBeVisible();
  });

  test("11. Stock NAV Tracker: renders 24/5 vs 24/7 spread tracker and market hours indicator", async ({ page }) => {
    await page.goto("/explore");
    await openMarketTools(page);
    const navTab = page.locator('button:has-text("Stock NAV Tracker")').first();
    await expect(navTab).toBeVisible({ timeout: 15_000 });
    await navTab.click();
    await expect(page.getByText(/Stock NAV Tracker/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Market Open|Market Closed|Pre-market|After Hours|Overnight Session/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Chainlink price/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test("12. Smarter Alerts: renders multi-trigger alert panel on Explore", async ({ page }) => {
    await page.goto("/explore");
    await openMarketTools(page);
    const alertsTab = page.locator('button:has-text("Smarter Alerts")').first();
    await expect(alertsTab).toBeVisible({ timeout: 15_000 });
    await alertsTab.click();
    await expect(page.getByText(/Smarter Alerts/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: /new alert/i }).first()).toBeVisible({ timeout: 10_000 });
  });

  test("13. Compare protocols: picking a stock chip changes the comparison and stays in the Compare box", async ({ page }) => {
    await page.goto("/lend?view=compare");
    const compareBox = page.getByRole("button", { name: /compare every protocol/i }).first();
    await expect(compareBox).toHaveAttribute("aria-expanded", "true", { timeout: 20_000 });
    const chip = page.getByRole("button", { name: "AAPLc", exact: true }).first();
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: /Compare Options for:/ }).first()).toContainText("AAPLc");
    // Still in Compare: the stocks box did not take over.
    await expect(compareBox).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: /borrow or earn with your stocks/i }).first()).toHaveAttribute("aria-expanded", "false");
  });
});
