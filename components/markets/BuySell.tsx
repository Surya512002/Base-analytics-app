import Link from "next/link";
import { buildSwapLink } from "@/lib/swap/swap-link";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";

/** Buy and Sell for one stock: both open the swap box with USDC on the other side. */
export default function BuySell({ address, symbol, large = false, onNavigate }: { address: string; symbol: string; large?: boolean; onNavigate?: () => void }) {
  const size = large ? "min-h-11 flex-1 px-4 text-sm" : "py-1 px-2.5 text-xs";
  const link = `inline-flex items-center justify-center rounded-xl font-bold text-white hover:opacity-90 active:scale-95 transition ${size}`;
  return (
    <div className={large ? "flex w-full gap-2" : "inline-flex gap-1"}>
      <Link href={buildSwapLink({ buy: address, sell: USDC_BASE })} onClick={onNavigate} aria-label={`Buy ${symbol}`} className={`${link} bg-green-600`}>
        Buy
      </Link>
      <Link href={buildSwapLink({ buy: USDC_BASE, sell: address })} onClick={onNavigate} aria-label={`Sell ${symbol}`} className={`${link} bg-red-600`}>
        Sell
      </Link>
    </div>
  );
}
