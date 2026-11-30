# Index auto-buy, timing and earning: research and plan

Written 2026-11-30. Live numbers were read that day.

Status: the safe scope was approved and built the same day: items 1–4 of section 5 and the opt-in "Earn
with this" step. Automatic lending, automatic borrowing and the reminder (item 5) were not built. The
sections below describe the app **before** that change.

## Short answer

| You asked for | Can we? | Why |
|---|---|---|
| Auto-buy the index on a schedule | **Partly** | The on-chain recurring buy exists, but only for 4 stocks, at $50 per plan |
| Buy at Monday open, daily close, Friday close | **Yes, as a time window** | Plan rules already support weekdays and a US Eastern window. Fixes needed (below) |
| Auto-lend so the user earns | **Not as described** | Lending a stock token earns 0% today |
| Handle 23-hour trading from Dec 6 | **Yes** | Mostly labels and timing choices. The tokens already trade 24/7 |

## 1. What the app has today

- `LimitOrderBook` recurring buys (`createDca`): USDC is held by the contract, a keeper runs each buy. The first run is immediate; later runs are `last run + interval`.
- Plan rules (`limit-orders/shared/planRules.ts`): weekdays, a US Eastern time window (30 minutes or more), dip and skip-if-up. Signed by the owner, applied by the keeper. They can only delay a buy. The rules code is in the live build; I did not confirm the keeper applies them.
- "My index" and one-tap basket buy, for any stock with a route.

Read from Base mainnet:

| Fact | Value |
|---|---|
| Stocks in the order book | NVDAc, AAPLc, MSFTc, GOOGLc |
| Limit per recurring plan | **$50** (the whole plan, not each buy) |
| Limit across all users, per stock | **$500** |
| Recurring plans ever created | **0** (`nextPlanId` = 1) |
| Orders ever created | 1 |
| Keeper fee | 0.1% |
| Oldest price a buy may use | 25 hours |
| Paused | No |
| External audit | None (`docs/ORDER-CAPS.md`) |

So scheduled buying has **never run on mainnet**.

## 2. Earning on the stocks

| Option | Earns | Catch |
|---|---|---|
| Supply the stock to Aave V4 | **0%** | Collateral only. Stocks cannot be borrowed, so nobody pays interest |
| Morpho stock markets | **0%** on the stock | The stock is collateral; the yield shown is for lending USDC |
| Stock + USDC pool or Beefy vault | Variable, sometimes high | Half the money must be USDC; price moves can cost more than fees; rewards-driven; small pools |

Live vault rates ranged from 0.14% to over 200%, and the extreme ones sit in pools holding a few dollars. The larger examples: NVDAc-USDC about 71% on $120k, GOOGLc-USDC about 19% on $139k. These change daily.

[Bitquery measured](https://bitquery.io/investigations/tokenized-stocks-liquidity-pools-lp-returns) 656 stock-token pools on five chains, 14 Oct to 10 Nov 2026: providers earned $7.30M in fees and lost $9.65M to price moves, ending 6% a year down after rewards. Aerodrome on Base lost on trading and was positive only because of AERO rewards. One analyst, four weeks.

**Decision:** no automatic lending. It would either earn nothing or move a user into a position that can lose money without them choosing it. It would also need a new contract, because the order book sends bought stock straight to the owner.

### Borrowing (already live)

"Borrow against your index" locks stocks in Aave V4 and lends USDC.

- 8 stocks: AAPLc, AMZNc, GOOGLc, METAc, MSFTc, NVDAc, TSLAc, SPCXc.
- 3.50% a year (SPCXc 3.85%), variable. About $2.28M available.
- Maximum loan 55–79% of the stock's value, by stock.
- Example: $1,000 of NVDAc (70%) at a health factor of 2 borrows about $350, costs about $12 a year, and is sold if NVDAc falls about 50%.
- Prices freeze on weekends, then can gap when they resume.
- **Never automatic:** it creates a debt and can sell the user's stock.

### Aerodrome pools ("auto lending on Aero")

Aerodrome is an exchange, not a lender: the user supplies a stock + USDC pool. Beefy vaults on top of it already reinvest the AERO rewards automatically, and the app deposits with USDC, ETH or the stock.

- 12 stocks have a Beefy vault holding at least $10,000.
- Rates move violently. Over the last 34 daily readings: NVDAc 5.7% to 2,107% (now 71%), AAPLc 4.0% to 144% (now 4%), GOOGLc 7.1% to 118% (now 19%). Source: Beefy's public API.
- Unstaked pool positions show close to 0%: the yield comes from staked rewards.
- The vault pauses deposits and withdrawals for a short while after a sharp price move.
- A scheduled buy cannot deposit by itself: the stock lands in the wallet and moving it needs the user's signature, a new spending permission or a new contract.

**Possible addition:** an opt-in "Earn with this" step after a buy, only for pools of at least $10,000, showing the 30-day low and high next to today's rate and the loss risk. One tap, never automatic.

Borrowing to fund a pool stacks both risks (the stock can be sold while the pool is losing). Do not offer it as a one-tap flow.

## 3. The Dec 6 change

- **NYSE Arca and Nasdaq** start 23-hour, 5-day trading on **Sunday Dec 6, 9:00 p.m. ET**. The NYSE main exchange keeps its hours ([Simpson Thacher](https://www.stblaw.com/further-developments-in-extended-trading-23-5-trading-to-begin-in-december-2026/)).
- Sessions: overnight 9 p.m.–4 a.m., early 4–9:30, core 9:30–4, late 4–8. Break 8–9 p.m. Monday to Thursday. Week ends Friday 8 p.m.
- The **official open and close do not change**.
- Overnight: limited liquidity and wider spreads expected, 20% price bands, halts around corporate actions ([Jones Day](https://www.jonesday.com/en/insights/2026/09/nyse-and-nasdaq-move-to-23hour-trading-day-overnight-session-is-an-evolution-but-not-yet-a-revolution)). Neither memo says how holidays work overnight.
- On Base, the Chainlink stock feeds [already run 24/5 and include overnight data](https://docs.chain.link/data-feeds/tokenized-equity-feeds/coinbase). They hold the last price when closed and pause during corporate actions.

For us: Dec 6 unlocks no new on-chain trading time. The app should name the sessions correctly (today everything outside 9:30–4 reads "closed") and keep the regular session as the default.

## 4. Problems users would hit

| # | Problem | Evidence | Fix |
|---|---|---|---|
| 1 | "Buy at the open" is not the exchange's opening price | Buys swap in a Base pool, allowed up to 3–3.5% worse than the oracle | Say "just after the open"; show the actual fill |
| 2 | **Buys can run on weekends and holidays at an old price** | Feed quiet from Fri Nov 27 13:35 to Sun 20:00, so buys were allowed until Sat 14:35. On Thanksgiving the gap was 24.7h, under the 25h limit | Trading-day rule in the keeper; correct the "nothing runs on weekends" text |
| 3 | A weekly open-time plan can skip a week | Interval is fixed seconds: after US clocks change on Mar 14, 2027 a 9:30 run lands at 10:30, outside a 9:30–10:30 window (from reading the code, not run) | Use an interval shorter than the period (6 days for weekly) and let the weekday and window set the time |
| 4 | Holidays and 1 p.m. early closes ignored by rules | `planRules.ts` has no calendar | Reuse the calendar in `lib/stocks/nav-tracker.ts` |
| 5 | Time zones | In India the open is 8:00 p.m. now and 7:00 p.m. from March; the close is after midnight | Show every time in the user's local time and ET |
| 6 | Most index stocks cannot be automated | 4 order-book stocks; about 62 have usable pools | Reminder plus one-tap basket buy for the rest |
| 7 | $50 plan limit | On-chain caps | Owner decision; see section 6 |
| 8 | Money sits idle | The whole budget is held by the contract up front, earning nothing | Say so before they confirm; suggest short plans |
| 9 | Many confirmations | One approval plus one per stock | Show the count first |
| 10 | A missed buy is silent | One keeper; no notice to the user | Show last run and reason for waiting; notify |
| 11 | Thin pools | Some buys are refused and wait | Warn per stock before creating |
| 12 | A failed rules check runs the plan anyway | `docs/PLAN-RULES.md`, accepted limits | Matters more with short intervals: the trading-day and time rules need to fail closed, or the user must be told |
| 13 | Moved to a restricted country | Region check is in the app; the keeper still runs existing plans | Decide whether the keeper should check |
| 14 | Overnight buying | Thin and wider spreads expected | Off by default, with a warning |

## 5. Plan

### Build now (before the Dec 12 deadline, no new contract, no custody of funds)

1. **Market sessions** (Dec 6 ready): pre-market, regular, after-hours, overnight, break, weekend, holiday, early close, in local time.
2. **"When should it buy?"** in Auto-invest: *After the open* (default 9:45–10:15 ET, skipping the first minutes), *Before the close* (3:30–4:00), on every trading day, Mondays or Fridays. Monday and Friday at different times are two plans.
3. **Correct scheduling**: trading-day and early-close awareness, the shorter interval, fail-closed behaviour, corrected weekend text. Needs a keeper redeploy.
4. **Plan status**: next run, last run, why it is waiting.

### After that, if time allows

5. **Reminder to buy** for stocks that cannot be automated: a notification at the chosen time that opens a filled-in basket buy.
6. **Earn, honestly**: after buying, show that lending the stock earns 0%, with pools as a manual choice and their risks.

### Not now

- Automatic lending (section 2).
- Full automation for every stock. It needs a new contract or a server allowed to spend users' USDC; neither should ship unreviewed.

## 6. Owner steps (cannot be done by code)

1. **Run one small real recurring plan on mainnet** (`docs/MAINNET-CANARY.md`). Nothing has ever run there; do this before showing it to anyone.
2. Confirm the keeper is running, funded and applying rules.
3. Decide whether to raise the $50 limit. The contract is unaudited, so raising it raises what a bug could cost.

## Not checked

Keeper health and its gas balance; whether live plan rules take effect; wallet-notification delivery; how overnight feeds behave after Dec 6; legal advice on automated buying in any country.
