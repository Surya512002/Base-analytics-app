const REF_KEY = "base_referrer";
const REF_BONUS_KEY = "base_referral_bonus_xp";

export function readStoredReferrer(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(REF_KEY);
}

export function storeReferrer(code: string) {
  if (typeof window === "undefined" || !code) return;
  if (!localStorage.getItem(REF_KEY)) {
    localStorage.setItem(REF_KEY, code.toLowerCase());
  }
}

export function readReferralBonusXp(address?: string): number {
  if (typeof window === "undefined") return 0;
  if (address) {
    const key = `base_referral_bonus_xp_${address.toLowerCase()}`;
    const perWallet = parseInt(localStorage.getItem(key) || "0", 10);
    if (perWallet > 0) return perWallet;
  }
  return parseInt(localStorage.getItem(REF_BONUS_KEY) || "0", 10);
}

export function setReferralBonusXp(xp: number, address?: string) {
  if (typeof window === "undefined") return;
  if (address) {
    localStorage.setItem(
      `base_referral_bonus_xp_${address.toLowerCase()}`,
      String(xp)
    );
    return;
  }
  localStorage.setItem(REF_BONUS_KEY, String(xp));
}

export async function registerReferralJoin(
  address: string,
  referrerCode: string | null
): Promise<{ bonusXp: number; referredBy: string | null }> {
  if (!referrerCode?.trim()) return { bonusXp: 0, referredBy: null };
  try {
    const res = await fetch("/api/referral", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, referrer: referrerCode.trim() }),
    });
    if (!res.ok) return { bonusXp: 0, referredBy: null };
    const data = (await res.json()) as { bonusXp?: number; referredBy?: string };
    const bonus = data.bonusXp ?? 0;
    if (bonus > 0) setReferralBonusXp(bonus, address);
    return { bonusXp: bonus, referredBy: data.referredBy ?? null };
  } catch {
    return { bonusXp: 0, referredBy: null };
  }
}

export async function fetchReferralStats(address: string) {
  try {
    const res = await fetch(`/api/referral?address=${encodeURIComponent(address)}`);
    if (!res.ok) return { invites: 0, bonusXp: readReferralBonusXp(address) };
    return (await res.json()) as { invites: number; bonusXp: number };
  } catch {
    return { invites: 0, bonusXp: readReferralBonusXp(address) };
  }
}

const TOKEN_REF_PREFIX = "launchpad_ref_";

export function storeTokenReferrer(token: string, ref: string) {
  if (typeof window === "undefined" || !ref) return;
  const t = token.trim().toLowerCase();
  const r = ref.trim().toLowerCase();
  if (!t.startsWith("0x") || t.length !== 42) return;
  if (!r.startsWith("0x") || r.length !== 42) return;
  // Persist across tab close so referral fees still apply on return.
  localStorage.setItem(`${TOKEN_REF_PREFIX}${t}`, r);
  sessionStorage.setItem(`${TOKEN_REF_PREFIX}${t}`, r);
}

export function readTokenReferrer(token: string): string | null {
  if (typeof window === "undefined") return null;
  const key = `${TOKEN_REF_PREFIX}${token.trim().toLowerCase()}`;
  return sessionStorage.getItem(key) || localStorage.getItem(key);
}

export function captureTokenReferrerFromUrl(token: string) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  const ref = params.get("ref");
  if (ref?.startsWith("0x") && ref.length === 42) {
    storeTokenReferrer(token, ref);
  }
}

const inviterCache = new Map<string, string | null>();

/**
 * Who invited this wallet: the join saved on the server (signed in, so it follows the wallet to any
 * device and can't be changed), else the first invite link this browser opened. Never blocks a trade.
 */
export async function resolveInviter(address: string): Promise<string | null> {
  const key = address.toLowerCase();
  if (!inviterCache.has(key)) {
    try {
      const res = await fetch(`/api/referral?address=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(2500) });
      const data = res.ok ? ((await res.json()) as { inviter?: string | null }) : null;
      // Only a saved answer is remembered; a failed lookup is asked again next trade.
      if (data) inviterCache.set(key, data.inviter ?? null);
    } catch {
      /* fall back to this browser's link */
    }
  }
  return inviterCache.get(key) ?? readStoredReferrer();
}

/** Tells the server a stock trade paid an inviter, so it can check the fee on Base and let them know. Fire and forget. */
export function reportInvitePaid(hash: string, inviter: string) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return;
  void fetch("/api/referral/paid", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hash, inviter }),
    keepalive: true,
  }).catch(() => {});
}
