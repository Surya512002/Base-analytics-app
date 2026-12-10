/** The two everyday places that sit inside another page, so every menu links to them the same way. */
export const AUTO_INVEST_HREF = "/swap?mode=recurring&plan=basket";
export const INDEX_HREF = "/swap?mode=recurring&plan=index";
export const MY_STOCKS_HREF = "/lend?view=portfolio";
export const MY_ORDERS_HREF = "/lend?view=orders";
export const LIMIT_ORDERS_HREF = "/trade?ticket=orders";
export const STOCK_LIST_HREF = "/explore?list=stocks";
/** Sell several tokens for USDC or ETH in one go (the box opens itself). */
export const SELL_MANY_HREF = "/swap#sell-many";
/** Fill a stock pool paying with USDC, ETH or the stock. */
export const SMART_DEPOSIT_HREF = "/lend#smart-deposit";
/** Borrow USDC from Aave against the stocks you hold. */
export const BORROW_HREF = "/lend?view=portfolio#borrow";
/** The one-stock plan form with this stock already chosen. */
export const autoInvestStockHref = (token: string) => `/swap?mode=recurring&token=${encodeURIComponent(token.toLowerCase())}`;
