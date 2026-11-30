/**
 * Limit Order Book Configuration for Base Analytics
 *
 * Verified against official deployment documentation and live on-chain state:
 * - Native USDC on Base: 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 (Circle Official Docs: https://developers.circle.com/stablecoins/usdc-on-mainnet)
 * - Uniswap V3 SwapRouter02 on Base: 0x2626664c2603336E57B271c5C0b26F421741e481 (Uniswap Official Docs: https://docs.uniswap.org/contracts/v3/reference/deployments/base-deployments)
 * - Chainlink USD feeds on Base: 8 decimals, 0.5% deviation threshold, 86400s heartbeat (Chainlink Official: data.chain.link)
 * - Tokenized Stocks on Base: Coinbase Tokenized Stocks (Base Official: https://www.base.org/stocks & lib/stocks/tokenized-stocks-registry.ts)
 */

import { getAddress, type Address } from "viem";
import sepoliaDeployment from "./sepoliaDeployment.json";

export interface StockMarketConfig {
  stockToken: Address;
  symbol: string;
  name: string;
  decimals: number;
  feed: Address;
  poolFee: number; // Uniswap V3 fee tier e.g. 3000 (0.3%)
  maxStalenessSeconds: number;
  maxStockIn?: bigint;
  maxQuoteIn?: bigint;
  maxDeviationBps?: number;
  logo?: string;
  category?: string;
  /** "stock" = Coinbase tokenized equity, "coin" = crypto asset (WETH, cbBTC). Defaults to stock. */
  kind?: "stock" | "coin";
}

export interface QuoteTokenConfig {
  address: Address;
  symbol: string;
  decimals: number;
}

export interface LimitOrdersConfig {
  orderBook: Address;
  swapAdapter: Address;
  quoteToken: QuoteTokenConfig;
  markets: StockMarketConfig[];
  defaultMaxDeviationBps: number;
  defaultKeeperFeeBps: number;
  maxStockIn: bigint;
  maxQuoteIn: bigint;
}

// Verified native USDC on Base (Circle official)
export const USDC_BASE_ADDRESS = getAddress("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");

// Verified Uniswap V3 SwapRouter02 on Base (Uniswap official)
export const UNISWAP_V3_ROUTER02_BASE = getAddress("0x2626664c2603336E57B271c5C0b26F421741e481");

/**
 * 300 bps (3.0%) MAX_DEVIATION_BPS rationale:
 * Tokenized equities on Base DEX pools trade with slightly wider spreads than high-liquidity crypto pairs.
 * Setting deviation too tight (<1.5%) causes false reverts on stop-loss executions during market open gaps.
 * 300 bps balances strict front-running protection with guaranteed fill execution.
 */
export const DEFAULT_MAX_DEVIATION_BPS = 300;
export const DEFAULT_KEEPER_FEE_BPS = 10; // 0.10%

/**
 * 90,000s (25 hours) maxStaleness rationale:
 * Chainlink equity feeds on Base have an 86,400s (24h) heartbeat and a 0.5% deviation threshold.
 * Setting maxStaleness to 3600s would falsely revert every order during low-volatility trading days.
 * 90,000s provides a 1-hour grace window over the 24h heartbeat for OCR network propagation. It does
 * not stop execution as soon as the market closes: the keeper holds stock plans outside market hours.
 */
export const EQUITY_MAX_STALENESS_SECONDS = 90000;

/**
 * 3,600s (1 hour) maxStaleness for crypto feeds: Chainlink ETH/USD and cbBTC/USD update at least every ~20 minutes
 * (observed 10-17 min old on mainnet). One hour tolerates a missed round and still halts fills if the feed stops.
 */
export const CRYPTO_MAX_STALENESS_SECONDS = 3600;

/**
 * Per-order caps, Stage 1 ("Beta"). These are deploy-time defaults: the contract enforces its own on-chain caps
 * (set by the owner via setMarket) and the UI reads the live on-chain values. Caps are sized from measured
 * Uniswap depth (limit-orders/scripts/recommend-caps.mjs), not guessed; stock pools are thin, so their caps
 * are liquidity-limited. Total value at risk per market is bounded separately by the contract's escrow ceilings
 * (setEscrowCaps). See docs/ORDER-CAPS.md for the staged rollout.
 */

/** Verified markets on Base Mainnet (Chain ID 8453) with active single-hop Uniswap V3 USDC pools */
export const BASE_MAINNET_MARKETS: StockMarketConfig[] = [
  {
    symbol: "NVDAc",
    name: "NVIDIA Corp (Coinbase)",
    stockToken: getAddress("0xb20000000000000000000078ee7ce2fe4908108c"),
    decimals: 8,
    // Chainlink Coinbase NVDA / USD Feed (0.5% deviation, 86400s heartbeat)
    feed: getAddress("0x04689a41629776563E6822F76f2e57D148d28513"),
    // Uniswap V3 USDC pool 0x60661b315553EB81872deEA9a66d567Cf0CCd33B
    poolFee: 3000,
    maxStalenessSeconds: EQUITY_MAX_STALENESS_SECONDS,
    maxStockIn: 600_000_000n, // 6.0 NVDAc (~$973 cap, deepest stock pool)
    maxQuoteIn: 1_000_000_000n, // $1,000 USDC
    category: "Tech",
    logo: "https://metadata.coinbase.com/equity_icons/1fee9b7a44e800d438dd9d96c3283e05784c925c2c871a48ff735950740b551a.png",
  },
  {
    symbol: "AAPLc",
    name: "Apple Inc (Coinbase)",
    stockToken: getAddress("0xb200000000000000000000c2e324d24d7eecd1fb"),
    decimals: 8,
    // Chainlink Coinbase AAPL / USD Feed (0.5% deviation, 86400s heartbeat)
    feed: getAddress("0x787f13dEa48Db0897CbCDD985de77809D837F988"),
    // Uniswap V3 USDC pool 0x97F35d1E92795327614BE000cd18cba1Be2c1931
    poolFee: 3000,
    maxStalenessSeconds: EQUITY_MAX_STALENESS_SECONDS,
    maxStockIn: 70_000_000n, // 0.70 AAPLc (~$250 cap, liquidity-limited)
    maxQuoteIn: 250_000_000n, // $250 USDC
    category: "Tech",
    logo: "https://metadata.coinbase.com/equity_icons/873819f4b14efe44b94abecbc8e8864d2998163abd0ca55b449ee6eb07d0d94c.png",
  },
  {
    symbol: "MSFTc",
    name: "Microsoft Corporation (Coinbase)",
    stockToken: getAddress("0xb200000000000000000000ab99cfa739e253872b"),
    decimals: 8,
    // Chainlink Coinbase MSFT / USD Feed (0.5% deviation, 86400s heartbeat)
    feed: getAddress("0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c"),
    // Uniswap V3 USDC pool 0xD73cBeCC0F62C7C1704332ED119514d6d84DC607
    poolFee: 10000,
    maxStalenessSeconds: EQUITY_MAX_STALENESS_SECONDS,
    maxDeviationBps: 350,
    maxStockIn: 20_000_000n, // 0.20 MSFTc (~$104 cap, thin 1% pool)
    maxQuoteIn: 100_000_000n, // $100 USDC
    category: "Tech",
    logo: "https://metadata.coinbase.com/equity_icons/e90930ade985016f48816c6bd9fd1e8274b28507f4833881b3a16c77c2a3e2e7.png",
  },
  {
    symbol: "GOOGLc",
    name: "Alphabet Inc (Coinbase)",
    stockToken: getAddress("0xb2000000000000000000002d0ba3164cc74f58b7"),
    decimals: 8,
    // Chainlink Coinbase GOOGL / USD Feed (0.5% deviation, 86400s heartbeat)
    feed: getAddress("0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2"),
    // Uniswap V3 USDC pool 0x8634EE4145A63E40E44e12A6Bb1B905Fcb8856a6
    poolFee: 3000,
    maxStalenessSeconds: EQUITY_MAX_STALENESS_SECONDS,
    maxStockIn: 34_000_000n, // 0.34 GOOGLc (~$100 cap, liquidity-limited)
    maxQuoteIn: 100_000_000n, // $100 USDC
    category: "Tech",
    logo: "https://metadata.coinbase.com/equity_icons/0e80e31df40f7c42b49a3c7f6d23c6351625d73f235aeb69006ddee9221702b0.png",
  },
  // ---- Crypto coins (same contract, Chainlink 24/7 feeds). Verified on-chain against Base mainnet. ----
  {
    symbol: "WETH",
    name: "Wrapped Ether",
    kind: "coin",
    stockToken: getAddress("0x4200000000000000000000000000000000000006"),
    decimals: 18,
    // Chainlink ETH / USD (8 decimals)
    feed: getAddress("0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70"),
    // Uniswap V3 WETH/USDC 0.3% pool 0x6c561B446416E1A00E8E93E221854d6eA4171372 (~$127M liquidity)
    poolFee: 3000,
    maxStalenessSeconds: CRYPTO_MAX_STALENESS_SECONDS,
    maxDeviationBps: 150,
    maxStockIn: 13_500_000_000_000_000_000n, // 13.5 WETH (~$24.5k cap; pool cost is flat to $100k)
    maxQuoteIn: 25_000_000_000n, // $25,000 USDC
    category: "Crypto",
    logo: "https://assets.coingecko.com/coins/images/2518/small/weth.png",
  },
  {
    symbol: "cbBTC",
    name: "Coinbase Wrapped BTC",
    kind: "coin",
    stockToken: getAddress("0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf"),
    decimals: 8,
    // Chainlink cbBTC / USD (8 decimals)
    feed: getAddress("0x07DA0E54543a844a80ABE69c8A12F22B3aA59f9D"),
    // Uniswap V3 cbBTC/USDC 0.05% pool 0xfBB6Eed8e7aa03B138556eeDaF5D271A5E1e43ef (~$7.7M liquidity)
    poolFee: 500,
    maxStalenessSeconds: CRYPTO_MAX_STALENESS_SECONDS,
    maxDeviationBps: 100,
    maxStockIn: 38_000_000n, // 0.38 cbBTC (~$24.6k cap; ~22 bp all-in at $25k)
    maxQuoteIn: 25_000_000_000n, // $25,000 USDC
    category: "Crypto",
  },
];

/** Build Base Sepolia Testnet Mock Config (Chain ID 84532) */
export function buildSepoliaConfig(): LimitOrdersConfig {
  const envBook = process.env.NEXT_PUBLIC_LIMIT_ORDER_BOOK_SEPOLIA;
  const envAdapter = process.env.NEXT_PUBLIC_LIMIT_ORDER_ADAPTER_SEPOLIA;
  const envQuote = process.env.NEXT_PUBLIC_LIMIT_ORDER_QUOTE_SEPOLIA;
  const envStock = process.env.NEXT_PUBLIC_LIMIT_ORDER_STOCK_SEPOLIA;
  const envFeed = process.env.NEXT_PUBLIC_LIMIT_ORDER_FEED_SEPOLIA;

  const orderBook = (envBook && envBook.startsWith("0x")
    ? getAddress(envBook)
    : getAddress(sepoliaDeployment.orderBook)) as Address;

  const swapAdapter = (envAdapter && envAdapter.startsWith("0x")
    ? getAddress(envAdapter)
    : getAddress(sepoliaDeployment.swapAdapter)) as Address;

  const quoteAddress = (envQuote && envQuote.startsWith("0x")
    ? getAddress(envQuote)
    : getAddress(sepoliaDeployment.quoteToken.address)) as Address;

  const markets: StockMarketConfig[] = sepoliaDeployment.markets.map((m) => {
    const isOverrideTarget = m.symbol === "mNVDA";
    const stockToken = (isOverrideTarget && envStock && envStock.startsWith("0x")
      ? getAddress(envStock)
      : getAddress(m.stockToken)) as Address;
    const feed = (isOverrideTarget && envFeed && envFeed.startsWith("0x")
      ? getAddress(envFeed)
      : getAddress(m.feed)) as Address;

    return {
      symbol: m.symbol,
      name: m.name,
      stockToken,
      decimals: m.decimals,
      feed,
      poolFee: m.poolFee,
      maxStalenessSeconds: m.maxStalenessSeconds,
      maxStockIn: BigInt(m.maxStockIn),
      maxQuoteIn: BigInt(m.maxQuoteIn),
      category: m.category,
    };
  });

  return {
    orderBook,
    swapAdapter,
    quoteToken: {
      address: quoteAddress,
      symbol: sepoliaDeployment.quoteToken.symbol,
      decimals: sepoliaDeployment.quoteToken.decimals,
    },
    markets,
    defaultMaxDeviationBps: 500,
    defaultKeeperFeeBps: 10,
    maxStockIn: BigInt(sepoliaDeployment.markets[0]?.maxStockIn || "1000000000000000000"),
    maxQuoteIn: BigInt(sepoliaDeployment.markets[0]?.maxQuoteIn || "100000000"),
  };
}

/** Base Sepolia Testnet Mock Config (Chain ID 84532) */
export const BASE_SEPOLIA_CONFIG: LimitOrdersConfig = buildSepoliaConfig();

/** Base Mainnet Config (Chain ID 8453) */
export const BASE_MAINNET_CONFIG: LimitOrdersConfig = {
  orderBook: (process.env.NEXT_PUBLIC_LIMIT_ORDER_BOOK_MAINNET as Address) ||
    (process.env.NEXT_PUBLIC_LIMIT_ORDER_BOOK as Address) ||
    getAddress("0x0000000000000000000000000000000000000000"),
  swapAdapter: (process.env.NEXT_PUBLIC_LIMIT_ORDER_ADAPTER_MAINNET as Address) ||
    getAddress("0x0000000000000000000000000000000000000000"),
  quoteToken: {
    address: USDC_BASE_ADDRESS,
    symbol: "USDC",
    decimals: 6,
  },
  markets: BASE_MAINNET_MARKETS,
  defaultMaxDeviationBps: DEFAULT_MAX_DEVIATION_BPS,
  defaultKeeperFeeBps: DEFAULT_KEEPER_FEE_BPS,
  // Beta caps: small ~$100 limits per order & per DCA plan
  maxStockIn: 100_000_000n, // 1.0 whole stock (~$188)
  maxQuoteIn: 100_000_000n, // 100 USDC ($100)
};

/** Get configuration for active chain */
export function getLimitOrdersConfig(chainId?: number): LimitOrdersConfig {
  if (chainId === 84532) {
    return buildSepoliaConfig();
  }
  return BASE_MAINNET_CONFIG;
}

/**
 * Validates if the required contracts & markets are configured for the active chain.
 * Returns an explanatory string if missing or misconfigured, or null if valid.
 */
export function getOrdersConfigError(config: LimitOrdersConfig, chainId?: number): string | null {
  if (chainId !== 8453 && chainId !== 84532) {
    return `Unsupported network (chain ID ${chainId || "unknown"}). Orders are supported on Base (8453) and Base Sepolia (84532).`;
  }
  const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

  if (chainId === 84532) {
    if (!config.orderBook || config.orderBook === ZERO_ADDR) {
      return "Sepolia order book address not configured";
    }
    if (!config.swapAdapter || config.swapAdapter === ZERO_ADDR) {
      return "Sepolia swap adapter not configured";
    }
    if (!config.quoteToken?.address || config.quoteToken.address === ZERO_ADDR) {
      return "Sepolia quote token address not configured";
    }
    if (!config.markets || config.markets.length === 0) {
      return "No trading markets configured for Base Sepolia";
    }
  }

  if (chainId === 8453) {
    if (config.orderBook && config.orderBook !== ZERO_ADDR && (!config.markets || config.markets.length === 0)) {
      return "No trading markets configured for Base mainnet";
    }
  }

  return null;
}
