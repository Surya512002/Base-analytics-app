import { txDebug } from "@/lib/utils/tx-debug";
import { isRpcInfrastructureError } from "@/lib/utils/base-rpc";

const raw = (e: unknown) => {
  if (e && typeof e === "object") {
    const { code, message, shortMessage, details } = e as Record<string, unknown>;
    return [code, shortMessage, message, details].filter((v) => v != null).join(" ");
  }
  return String(e ?? "");
};

/** Wallet phrases mapped to what to do next. First match wins, so the more specific ones come first. */
const RULES: Array<[RegExp, string]> = [
  [/insufficient funds|exceeds balance|insufficient balance|transfer amount exceeds/i, "Not enough balance for this amount plus the network fee. Lower the amount or add a little ETH on Base."],
  [/slippage|too little received|insufficient output|min(imum)? ?out|price (moved|changed)/i, "The price moved while you were confirming. Get a fresh quote and try again, or allow a little more slippage."],
  [/nonce|replacement (transaction )?underpriced|already known/i, "Your wallet has another transaction waiting. Let it finish (or cancel it in the wallet), then try again."],
  [/chain ?id|wrong network|unsupported chain|switch.*chain/i, "Your wallet is on another network. Switch it to Base and try again."],
  [/gas|intrinsic|out of gas/i, "The wallet couldn't work out the network fee. Try again; if it repeats, try a smaller amount."],
  [/timeout|timed out|took too long/i, "The wallet took too long to answer. Check it for a waiting prompt, and BaseScan before retrying, so you don't pay twice."],
  [/execution reverted|reverted/i, "The trade didn't go through on Base. Refresh the quote and try again."],
];

/**
 * A wallet error in plain words, or null when the person cancelled it themselves (nothing to show).
 * Unknown errors keep the wallet's own first line, so nothing useful is hidden.
 */
export function txErrorText(e: unknown, fallback: string): string | null {
  txDebug("failed", e);
  const text = raw(e);
  if (/reject|user denied|\b4001\b/i.test(text) && !/paymaster|sponsor/i.test(text)) return null;
  if (isRpcInfrastructureError(e) || /rpc request failed|fetch failed|\b429\b|rate limit|capacity/i.test(text)) {
    return "The Base network is busy. If you approved it, check BaseScan in 30 seconds before retrying.";
  }
  for (const [re, msg] of RULES) if (re.test(text)) return msg;
  return (e instanceof Error ? e.message.split("\n")[0] : "") || fallback;
}
