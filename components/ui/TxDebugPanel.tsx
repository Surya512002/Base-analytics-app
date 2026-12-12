"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { clearTxDebug, isTxDebug, onTxDebug, txDebugLines } from "@/lib/utils/tx-debug";

const subscribe = (fn: () => void) => onTxDebug(fn);
const snapshot = () => txDebugLines().length;

/** Shown only in wallet debug mode (?debug=wallet): what the app asked the wallet and what it answered. */
export default function TxDebugPanel() {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  useSyncExternalStore(subscribe, snapshot, () => 0);
  useEffect(() => setOn(isTxDebug()), []);
  if (!on) return null;

  const lines = txDebugLines();
  const text = lines.map((l) => `${l.at} ${l.text}`).join("\n");
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  const off = () => {
    try {
      sessionStorage.removeItem("ba-debug-wallet");
    } catch {
      /* private mode */
    }
    setOn(false);
  };

  return (
    <section
      aria-label="Wallet debug log"
      className="fixed inset-x-2 top-2 z-[9999] rounded-lg border border-[var(--border)] bg-[#141413] text-[#F5F3EE] shadow-xl"
    >
      <div className="flex items-center gap-2 px-3 py-2 text-xs">
        <b className="mr-auto font-mono">Wallet debug · {lines.length} lines</b>
        <button type="button" onClick={copy} className="rounded border border-white/30 px-2 py-1">{copied ? "Copied" : "Copy"}</button>
        <button type="button" onClick={clearTxDebug} className="rounded border border-white/30 px-2 py-1">Clear</button>
        <button type="button" onClick={() => setOpen((o) => !o)} className="rounded border border-white/30 px-2 py-1">{open ? "Hide" : "Show"}</button>
        <button type="button" onClick={off} className="rounded border border-white/30 px-2 py-1">Off</button>
      </div>
      {open && (
        <pre className="max-h-[45vh] overflow-auto whitespace-pre-wrap break-all border-t border-white/15 px-3 py-2 font-mono text-[10px] leading-snug">
          {text || "Try the trade. Each wallet request and answer appears here."}
        </pre>
      )}
    </section>
  );
}
