import PageHero from "@/components/ui/PageHero";

/** The navy box at the top of Launch. */
export default function LaunchHeader() {
  return (
    <PageHero
      title="Launch a token on Base"
      subtitle="Make a B20 vanity token, a meme coin or a stock-paired token. You earn part of the fee on every trade of it."
    >
      <dl className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <dt className="text-[var(--ink-soft)]">Creator revenue</dt>
          <dd className="text-sm font-black">Earned on every DEX swap</dd>
        </div>
        <div>
          <dt className="text-[var(--ink-soft)]">Payouts</dt>
          <dd className="text-sm font-black">Straight to your wallet</dd>
        </div>
      </dl>
    </PageHero>
  );
}
