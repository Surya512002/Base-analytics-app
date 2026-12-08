# Real-money checklist

These flows pass tests and fork simulations but have never been run with real funds. Use about **$15 of USDC on Base** in total, from a wallet you control, outside the US. After each step, write down what happened. If anything looks wrong, stop and send the transaction link (BaseScan) and a screenshot.

Do the steps in the Base app first, then repeat steps 1 and 2 in MetaMask on desktop.

## 1. Buy and sell one stock (stock-sale fix, PR 168)
1. Swap → buy **$5 of NVDA** with USDC.
2. The after-trade card should say "Confirmed on Base" and offer **Buy NVDA every week with Auto-invest**. Don't start a plan.
3. Press **Sell what you just bought** and confirm.
4. ✅ Pass if: both trades confirm, the USDC comes back (minus 0.1% fee and price moves), and BaseScan shows a fee transfer to the app treasury on each trade.

## 2. Basket buy (Market → baskets)
1. Buy a basket with **$6 of USDC** in total.
2. ✅ Pass if: one wallet review, every stock in the basket arrives, and no leg is missing.

## 3. Invite fee and the "you earned" alert
Needs two wallets: A (the inviter) and B (a friend, never opened an invite link).
1. In wallet A, add the app in the Base app and turn on notifications.
2. Open A's invite link (Earn → Portfolio → "Invite friends, earn on their stock trades") in wallet B **before** B opens any other invite link.
3. In wallet B, buy **$5 of any stock**.
4. ✅ Pass if: within a minute A gets "You earned an invite fee", A's **Your invite earnings** shows it, and **Top inviters this week** lists A.

## 4. Share cards
1. Keep at least one stock you bought with USDC. In Holdings, open **Share** under it and **Copy link**.
2. Paste the link in a new browser tab: the page should show the same percentage as Holdings.
3. Paste the link in an X post draft (don't post): the preview image should appear after a few seconds.
4. In Trade history, a sale with a known profit has a **Share** button; check its link the same way.
5. ✅ Pass if: no dollar amounts on any card, and the percentage matches the app.

## 5. Daily movers alert
Nothing to do: if a stock you hold moves 3% or more in a day, wallet A gets one notification after 21:00 UTC.

## 6. Error messages
1. Try to buy more than your USDC balance.
2. ✅ Pass if: the button or message says in plain words that there isn't enough balance, and nothing is sent.
