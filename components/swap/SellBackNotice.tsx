import { THIN_BADGE, thinLevel } from "@/lib/stocks/sell-back";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Shown under a stock buy: what you would get back if you sold it right away. */
export default function SellBackNotice({
  checking,
  spentUsd,
  backUsd,
  lossPct,
  accepted,
  onAccept,
}: {
  checking: boolean;
  spentUsd: number | null;
  backUsd: number | null;
  lossPct: number | null;
  accepted: boolean;
  onAccept: (v: boolean) => void;
}) {
  const level = thinLevel(lossPct);
  return (
    <div role="status" className={`space-y-2 rounded-2xl border p-3 text-xs ${THIN_BADGE[level === "ok" ? "unknown" : level]}`}>
      {checking ? (
        <p>Checking what you could sell it back for…</p>
      ) : lossPct == null ? (
        <p>If you sold right now: — (we couldn’t get a price to sell it back)</p>
      ) : (
        <p>
          If you sold right now you’d get about <b className="tabular-nums">{usd(backUsd!)}</b> back from {usd(spentUsd!)} ({lossPct.toFixed(lossPct < 10 ? 1 : 0)}% less).
          {level !== "ok" && " This stock’s pool is thin."}
        </p>
      )}
      {level === "very-thin" && (
        <label className="flex cursor-pointer select-none items-center gap-2 border-t border-current/20 pt-2 font-semibold">
          <input type="checkbox" checked={accepted} onChange={(e) => onAccept(e.target.checked)} />
          <span>I understand I’d lose about {Math.round(lossPct!)}% if I sold now.</span>
        </label>
      )}
    </div>
  );
}
