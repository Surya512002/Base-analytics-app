import { todayUtcKey } from "@/lib/utils/check-in-status";

function todayTxCounterKey(address: string): string {
  return `base_inapp_txs_${address.toLowerCase()}_${todayUtcKey()}`;
}

function readTodayTxCounter(address: string): number {
  if (typeof window === "undefined") return 0;
  const n = parseInt(localStorage.getItem(todayTxCounterKey(address)) || "0", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function notifyPointsUpdated(address: string): void {
  if (typeof window === "undefined" || !address) return;
  try {
    window.dispatchEvent(
      new CustomEvent("base-points-updated", {
        detail: { address: address.toLowerCase() },
      })
    );
  } catch {
    // ignore
  }
}

/** Count a confirmed in-app transaction toward today's activity tally. */
export function recordInAppTransaction(
  address: string,
  opts?: { notify?: boolean }
): number {
  if (!address || typeof window === "undefined") return 0;

  const next = readTodayTxCounter(address) + 1;
  try {
    localStorage.setItem(todayTxCounterKey(address), String(next));
  } catch {
    // quota / private mode
  }

  if (opts?.notify !== false) {
    notifyPointsUpdated(address);
  }
  return next;
}

/** Record one confirmed wallet action: increment today's tx tally. */
export function recordConfirmedInAppAction(
  address: string,
  _action?: string,
  _nextCount?: number
): { credited: number; hitCap: boolean; txsToday: number } {
  const txsToday = recordInAppTransaction(address, { notify: false });
  notifyPointsUpdated(address);
  return { credited: 0, hitCap: false, txsToday };
}
