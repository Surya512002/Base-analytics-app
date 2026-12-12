/**
 * Wallet debug mode. Open the site with ?debug=wallet (and ?debug=off to stop; it also ends when the tab closes): every request the app sends
 * the wallet, and the wallet's raw answer, is kept in memory and shown in a panel to screenshot. It exists
 * because wallets (the Base app) answer a failed build with one vague line, "make sure you have enough funds".
 * Nothing leaves the device.
 */
const KEY = "ba-debug-wallet";
const MAX_LINES = 60;

type Line = { at: string; text: string };
const lines: Line[] = [];
const listeners = new Set<() => void>();

export function isTxDebug(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const q = new URLSearchParams(window.location.search).get("debug");
    // Session only, so the panel never sticks on a phone; the old flag kept it on for good.
    localStorage.removeItem(KEY);
    if (q === "wallet") sessionStorage.setItem(KEY, "1");
    if (q === "off") sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function txDebugLines(): readonly Line[] {
  return lines;
}

export function onTxDebug(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function clearTxDebug() {
  lines.length = 0;
  listeners.forEach((f) => f());
}

export function txDebug(label: string, detail?: unknown) {
  if (!isTxDebug()) return;
  lines.push({ at: new Date().toISOString().slice(11, 23), text: detail === undefined ? label : `${label} ${describe(detail)}` });
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  listeners.forEach((f) => f());
}

/** A short, readable form: long calldata is cut, a URL keeps only its host, an error keeps every field. */
export function describe(v: unknown): string {
  try {
    return JSON.stringify(v, (_k, x) => {
      if (typeof x === "bigint") return x.toString();
      if (x instanceof Error) {
        const extra = Object.fromEntries(Object.entries(x as unknown as Record<string, unknown>));
        return { name: x.name, message: x.message, ...extra, ...(x.cause !== undefined ? { cause: x.cause } : {}) };
      }
      if (typeof x === "string") {
        if (/^https?:\/\//.test(x)) {
          try {
            return `${new URL(x).host}/…`;
          } catch {
            return "url";
          }
        }
        if (/^0x[0-9a-fA-F]{80,}$/.test(x)) return `${x.slice(0, 10)}…(${(x.length - 2) / 2} bytes)`;
      }
      return x;
    });
  } catch {
    return String(v);
  }
}

type Eip1193 = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };

/** The same provider, logging each request and its answer while debug mode is on. */
export function withTxDebug<P extends Eip1193>(provider: P): P {
  if (!isTxDebug()) return provider;
  const request = async (args: { method: string; params?: unknown[] }) => {
    txDebug(`→ ${args.method}`, args.params ?? []);
    try {
      const out = await provider.request(args);
      txDebug(`← ${args.method} ok`, out);
      return out;
    } catch (e) {
      txDebug(`✕ ${args.method}`, e);
      throw e;
    }
  };
  // A Proxy keeps every other method and property of the wallet's provider as it is.
  return new Proxy(provider, { get: (t, k, r) => (k === "request" ? request : Reflect.get(t, k, r)) });
}
