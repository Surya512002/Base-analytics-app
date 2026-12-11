/**
 * Link-preview images (X, Farcaster, Telegram, iMessage…), v6: Parchment ledger, matching the site.
 *
 * Ivory paper, ink type, 1px hairlines, square corners; Newsreader headlines, JetBrains Mono figures,
 * sage for gains and terracotta for losses, ochre only on gifts. Rules: readable at X's ~500px preview width
 * (nothing under 20px), one message per card, real data only — prices carry their timestamp,
 * nothing is invented when data is missing. Satori: flexbox only, every multi-child div has
 * display:flex.
 */
import type { ReactElement } from "react";
import { BrandLogoMark } from "@/lib/brand/logo-mark";
import { OG_SECTIONS, type OgSection } from "./sections";

const SITE = "baseanalytics.app";

/** The site's light (Parchment) tokens from app/globals.css. */
const W = {
  strong: "#141413",
  soft: "#2E2D2A",
  muted: "#5C5A54",
  glass: "#EBE8E0",
  glassBorder: "#D8D3C8",
  ink: "#F5F3EE",
  gold: "#7A5A22",
  up: "#3F6B4C",
  down: "#9A4A3E",
} as const;

export const OG_FONT = { serif: "Newsreader", mono: "JetBrains Mono", sans: "Figtree" } as const;
const SERIF = { fontFamily: OG_FONT.serif, fontWeight: 500 } as const;
const MONO = { fontFamily: OG_FONT.mono } as const;

const RIBBON = "linear-gradient(90deg, #C9A45C 0%, #8A6A2E 50%, #C9A45C 100%)";

/** Ivory paper with a hairline-ruled sheet, as on the site. */
export function Frame({ children }: { children: ReactElement | ReactElement[] }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        position: "relative",
        backgroundColor: "#F5F3EE",
        border: "1px solid #D8D3C8",
        padding: "46px 56px",
        color: W.strong,
        fontFamily: "Figtree",
        fontWeight: 500,
      }}
    >
      {children}
    </div>
  );
}

export function Brand({ right }: { right?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 22, borderBottom: `1px solid ${W.glassBorder}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <BrandLogoMark size={52} />
        <div style={{ display: "flex", fontSize: 26, fontWeight: 800, letterSpacing: 3 }}>BASE ANALYTICS</div>
      </div>
      {right ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 20,
            fontWeight: 800,
            letterSpacing: 2,
            textTransform: "uppercase",
            color: W.muted,
          }}
        >
          <div style={{ display: "flex", width: 10, height: 10, borderRadius: 999, backgroundColor: "#6F9A7C" }} />
          {right}
        </div>
      ) : (
        <div style={{ display: "flex" }} />
      )}
    </div>
  );
}

export function Footer({ left, cta }: { left: string; cta: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "auto", paddingTop: 22, borderTop: `1px solid ${W.glassBorder}` }}>
      <div style={{ display: "flex", fontSize: 22, color: W.muted, fontWeight: 500 }}>{left}</div>
      <div
        style={{
          display: "flex",
          fontSize: 26,
          fontWeight: 800,
          color: W.ink,
          backgroundColor: W.strong,
          padding: "14px 28px",
          borderRadius: 2,
        }}
      >
        {cta}
      </div>
    </div>
  );
}

function Pill({ children }: { children: string }) {
  return (
    <div
      style={{
        display: "flex",
        fontSize: 22,
        fontWeight: 800,
        padding: "8px 16px",
        borderRadius: 2,
        color: W.soft,
        backgroundColor: W.glass,
        border: `1px solid ${W.glassBorder}`,
      }}
    >
      {children}
    </div>
  );
}

/** A small four-point sparkle (two crossed bars). */
function Sparkle({ x, y, size, color = "rgba(20,20,19,0.35)" }: { x: number; y: number; size: number; color?: string }) {
  const bar = size * 0.2;
  return (
    <div style={{ position: "absolute", left: x, top: y, width: size, height: size, display: "flex" }}>
      <div style={{ position: "absolute", left: (size - bar) / 2, top: 0, width: bar, height: size, borderRadius: size, backgroundColor: color, display: "flex" }} />
      <div style={{ position: "absolute", left: 0, top: (size - bar) / 2, width: size, height: bar, borderRadius: size, backgroundColor: color, display: "flex" }} />
    </div>
  );
}

/**
 * The open gift box from the app's claim screen: lid tilted up, the gift card peeking out,
 * gold ribbon and bow, sparkles around it. 440 x 440.
 */
export function OgGiftBox(props: { label?: string; value?: string; dim?: boolean }) {
  return (
    <div style={{ position: "relative", width: 374, height: 374, display: "flex" }}>
      <div style={{ position: "absolute", left: -33, top: -33, width: 440, height: 440, display: "flex", transform: "scale(0.85)" }}>
        <GiftBoxDrawing {...props} />
      </div>
    </div>
  );
}

function GiftBoxDrawing({ label = "GIFT", value = "For you", dim = false }: { label?: string; value?: string; dim?: boolean }) {
  const body = dim
    ? "linear-gradient(160deg, #BDB7AB 0%, #A39C8F 50%, #8F897D 100%)"
    : "linear-gradient(160deg, #3A3833 0%, #2E2D2A 45%, #141413 100%)";
  const lid = dim ? "linear-gradient(160deg, #D6D0C4 0%, #A39C8F 100%)" : "linear-gradient(160deg, #46433D 0%, #2E2D2A 100%)";
  const card = dim ? "linear-gradient(135deg, #EBE8E0 0%, #E2DED4 100%)" : "linear-gradient(135deg, #FAF9F6 0%, #F5F3EE 100%)";
  const valueSize = value.length > 14 ? 24 : value.length > 7 ? 30 : 42;
  return (
    <div style={{ position: "relative", width: 440, height: 440, display: "flex" }}>
      <div
        style={{
          position: "absolute",
          left: 20,
          top: 50,
          width: 400,
          height: 400,
          display: "flex",
          borderRadius: 999,
          backgroundImage: "radial-gradient(circle, rgba(201,164,92,0.28) 0%, rgba(201,164,92,0) 62%)",
        }}
      />
      <Sparkle x={14} y={128} size={26} />
      <Sparkle x={396} y={200} size={34} color={W.gold} />
      <Sparkle x={34} y={336} size={20} />
      <Sparkle x={384} y={378} size={22} />
      <Sparkle x={336} y={36} size={18} />
      <Sparkle x={92} y={30} size={16} color={W.gold} />

      {/* the gift card, peeking out */}
      <div
        style={{
          position: "absolute",
          left: 120,
          top: 118,
          width: 220,
          height: 140,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          padding: "16px 20px",
          borderRadius: 6,
          color: W.strong,
          backgroundImage: card,
          border: "1px solid #D8D3C8",
          boxShadow: "0 12px 28px rgba(20,20,19,0.14)",
          transform: "rotate(-6deg)",
        }}
      >
        <div style={{ display: "flex", fontSize: 20, fontWeight: 800, letterSpacing: 4 }}>{label}</div>
        <div style={{ display: "flex", ...SERIF, fontSize: valueSize, letterSpacing: -1, lineHeight: 1 }}>{value}</div>
      </div>

      {/* box body */}
      <div
        style={{
          position: "absolute",
          left: 70,
          top: 226,
          width: 300,
          height: 196,
          display: "flex",
          borderRadius: 52,
          backgroundImage: body,
          boxShadow: "0 24px 48px rgba(20,20,19,0.22)",
          overflow: "hidden",
        }}
      >
        <div style={{ position: "absolute", left: 128, top: 0, width: 44, height: 196, display: "flex", backgroundImage: RIBBON }} />
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: 300,
            height: 80,
            display: "flex",
            backgroundImage: "linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0) 100%)",
          }}
        />
        <div style={{ position: "absolute", left: 30, top: 150, display: "flex", fontSize: 20, fontWeight: 800, letterSpacing: 4, color: dim ? "rgba(20,20,19,0.55)" : "rgba(245,243,238,0.72)" }}>
          BASE
        </div>
      </div>

      {/* lid, tilted up, with the bow */}
      <div style={{ position: "absolute", left: 14, top: 4, width: 340, height: 132, display: "flex", transform: "rotate(-12deg)" }}>
        <div
          style={{
            position: "absolute",
            left: 102,
            top: 6,
            width: 72,
            height: 54,
            display: "flex",
            borderRadius: "50% 50% 10% 50%",
            border: "6px solid #C9A45C",
            backgroundImage: "linear-gradient(135deg, #D9BD84 0%, #8A6A2E 100%)",
            transform: "rotate(-24deg)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 166,
            top: 6,
            width: 72,
            height: 54,
            display: "flex",
            borderRadius: "50% 50% 50% 10%",
            border: "6px solid #C9A45C",
            backgroundImage: "linear-gradient(225deg, #D9BD84 0%, #8A6A2E 100%)",
            transform: "rotate(24deg)",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 152,
            top: 40,
            width: 36,
            height: 36,
            display: "flex",
            borderRadius: 999,
            backgroundColor: "#A9823F",
            border: "4px solid #D9BD84",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 66,
            width: 340,
            height: 66,
            display: "flex",
            borderRadius: 22,
            backgroundImage: lid,
            boxShadow: "0 10px 24px rgba(20,20,19,0.18)",
            overflow: "hidden",
          }}
        >
          <div style={{ position: "absolute", left: 148, top: 0, width: 44, height: 66, display: "flex", backgroundImage: RIBBON }} />
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: 340,
              height: 34,
              display: "flex",
              backgroundImage: "linear-gradient(180deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0) 100%)",
            }}
          />
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────── home / default card ─────────────────────────────

export interface ShareStockRow {
  symbol: string;
  price: number;
  change24h: number;
}

const FEATURES = ["Buy stocks", "Borrow USDC", "Earn", "Gifts"] as const;

export function renderHomeShareCard(input: { stocks: ShareStockRow[]; asOf: Date | null }): ReactElement {
  const rows = input.stocks.slice(0, 4);
  const hasPrices = rows.length === 4 && input.asOf !== null;
  const asOf = input.asOf
    ? `${input.asOf.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${input.asOf
        .toISOString()
        .slice(11, 16)} UTC`
    : "";

  return (
    <Frame>
      <Brand right="Built on Base" />

      <div style={{ display: "flex", flex: 1, alignItems: "center", gap: 20, marginTop: 6 }}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div style={{ display: "flex", fontSize: 20, fontWeight: 800, letterSpacing: 3, color: W.muted }}>PROGRAMMABLE STOCK MARKETS</div>
          <div style={{ display: "flex", ...SERIF, fontSize: 68, lineHeight: 1.04, letterSpacing: -2, marginTop: 10 }}>Tokenized US Equities on Base.</div>
          <div style={{ display: "flex", fontSize: 28, color: W.soft, marginTop: 12, lineHeight: 1.35 }}>
            Own US stocks in your own wallet. Borrow USDC against them.
          </div>

          {hasPrices ? (
            <div style={{ display: "flex", flexDirection: "column", marginTop: 22 }}>
              <div style={{ display: "flex", borderTop: `1px solid ${W.glassBorder}`, borderBottom: `1px solid ${W.glassBorder}` }}>
                {rows.map((r, i) => {
                  const up = r.change24h >= 0;
                  return (
                    <div
                      key={r.symbol}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        flex: 1,
                        padding: "12px 16px",
                        borderLeft: i === 0 ? "none" : `1px solid ${W.glassBorder}`,
                      }}
                    >
                      <div style={{ display: "flex", fontSize: 22, fontWeight: 800 }}>{r.symbol}</div>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 4, ...MONO }}>
                        <div style={{ display: "flex", fontSize: 21, color: W.soft }}>
                          ${r.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div style={{ display: "flex", fontSize: 21, fontWeight: 700, color: up ? W.up : W.down }}>
                          {up ? "+" : ""}
                          {r.change24h.toFixed(1)}%
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "flex", fontSize: 20, color: W.muted, marginTop: 10, ...MONO }}>Prices as of {asOf}</div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 12, marginTop: 28 }}>
              {FEATURES.map((f) => (
                <Pill key={f}>{f}</Pill>
              ))}
            </div>
          )}
        </div>
      </div>

      <Footer left={SITE} cta="Open the app →" />
    </Frame>
  );
}

// ───────────────────────────── section cards ─────────────────────────────

export function renderSectionCard(section: OgSection): ReactElement {
  const [headline, note] = OG_SECTIONS[section];
  return (
    <Frame>
      <Brand right="Built on Base" />
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", maxWidth: 860 }}>
        <div style={{ display: "flex", ...SERIF, fontSize: 88, lineHeight: 1.05, letterSpacing: -2 }}>{headline}</div>
        <div style={{ display: "flex", fontSize: 36, color: W.soft, marginTop: 22, lineHeight: 1.3 }}>{note}</div>
      </div>
      <Footer left="Independent app. Not affiliated with Base or Coinbase." cta={SITE} />
    </Frame>
  );
}

// ───────────────────────────── shared stock index ─────────────────────────────

/** Someone's index: the stocks, their weights and rules. No prices, so the card can't go stale. */
export function renderIndexCard(index: { weights: Record<string, number>; rules: { maxPct: number; cashPct: number } }): ReactElement {
  const rows = Object.entries(index.weights);
  const widest = Math.max(...rows.map(([, pct]) => pct));
  const columns = rows.length > 5 ? [rows.slice(0, Math.ceil(rows.length / 2)), rows.slice(Math.ceil(rows.length / 2))] : [rows];
  return (
    <Frame>
      <Brand right="Built on Base" />
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>
        <div style={{ display: "flex", ...SERIF, fontSize: 62, letterSpacing: -1.5 }}>A stock index on Base</div>
        <div style={{ display: "flex", fontSize: 28, color: W.soft, marginTop: 6 }}>
          {`${rows.length} stocks · at least ${index.rules.cashPct}% cash · no company above ${index.rules.maxPct}%`}
        </div>
        <div style={{ display: "flex", gap: 40, marginTop: 28 }}>
          {columns.map((column, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", flex: 1, gap: 12 }}>
              {column.map(([symbol, pct]) => (
                <div key={symbol} style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <div style={{ display: "flex", width: 150, fontSize: 28, fontWeight: 800 }}>{symbol}</div>
                  <div style={{ display: "flex", flex: 1, height: 14, borderRadius: 1, backgroundColor: W.glass }}>
                    <div style={{ display: "flex", width: `${(pct / widest) * 100}%`, height: 14, borderRadius: 1, backgroundColor: W.strong }} />
                  </div>
                  <div style={{ display: "flex", width: 110, justifyContent: "flex-end", fontSize: 26, fontWeight: 700, ...MONO }}>{`${pct}%`}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <Footer left="Weights set by the person who shared it. Not advice." cta="Copy this index →" />
    </Frame>
  );
}

// ───────────────────────────── gift / claim card ─────────────────────────────

export interface GiftShareData {
  amount: string; // e.g. "0.5 NVDAc"
  senderName: string | null;
  senderVerified: boolean;
  senderAddress: string;
  claimsRemaining: number;
  maxClaims: number;
  status: "open" | "locked" | "expired" | "full" | "closed";
  expiresAt: number;
  unlockAt: number;
  message: string;
}

function shortAddr(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

const STATUS_TEXT: Record<GiftShareData["status"], string> = {
  open: "Open now",
  locked: "Opens soon",
  expired: "Expired",
  full: "All claimed",
  closed: "Closed",
};

export function renderGiftShareCard(data: GiftShareData | null): ReactElement {
  if (!data) {
    return (
      <Frame>
        <Brand right="Base gift" />
        <div style={{ display: "flex", flex: 1, alignItems: "center", gap: 24 }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <div style={{ display: "flex", flexDirection: "column", ...SERIF, fontSize: 76, lineHeight: 1.04, letterSpacing: -2 }}>
              <div style={{ display: "flex" }}>A gift is</div>
              <div style={{ display: "flex" }}>
                waiting&nbsp;<span style={{ color: W.gold }}>for you.</span>
              </div>
            </div>
            <div style={{ display: "flex", fontSize: 28, color: W.soft, marginTop: 20, lineHeight: 1.35 }}>
              Tap the box, claim it, and it lands in your wallet on Base.
            </div>
          </div>
          <OgGiftBox />
        </div>
        <Footer left={SITE} cta="Open your gift →" />
      </Frame>
    );
  }

  const live = data.status === "open" || data.status === "locked";
  const sender = data.senderName ?? shortAddr(data.senderAddress);
  const when =
    data.status === "locked" && data.unlockAt
      ? `Opens ${new Date(data.unlockAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`
      : data.expiresAt && live
        ? `Until ${new Date(data.expiresAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`
        : null;
  // Only describe what is true for each state: a closed gift was refunded, not claimed.
  const slots = !live
    ? data.status === "full"
      ? `${data.maxClaims.toLocaleString("en-US")} of ${data.maxClaims.toLocaleString("en-US")} claimed`
      : null
    : data.maxClaims > 1
      ? `${data.claimsRemaining.toLocaleString("en-US")} of ${data.maxClaims.toLocaleString("en-US")} left`
      : "1 gift";
  const ended: Record<GiftShareData["status"], string> = {
    open: "",
    locked: "",
    full: "All claimed",
    expired: "Expired",
    closed: "Returned",
  };
  const headline = live ? data.amount : ended[data.status];

  return (
    <Frame>
      <Brand right={STATUS_TEXT[data.status]} />
      <div style={{ display: "flex", flex: 1, alignItems: "center", gap: 20 }}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div style={{ display: "flex", fontSize: 30, color: W.soft, fontWeight: 700 }}>
            {live ? "You've been sent" : data.status === "closed" ? "This gift was" : "This gift is"}
          </div>
          <div
            style={{
              display: "flex",
              fontSize: headline.length > 14 ? 60 : 80,
              ...SERIF,
              letterSpacing: -2,
              lineHeight: 1.05,
              marginTop: 6,
              color: live ? W.gold : W.strong,
            }}
          >
            {headline}
          </div>

          <div style={{ display: "flex", flexDirection: "column", marginTop: 22 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 30 }}>
              <span style={{ color: W.muted }}>from</span>
              <span style={{ fontWeight: 800 }}>{sender}</span>
              {data.senderVerified ? (
                <span
                  style={{
                    display: "flex",
                    fontSize: 20,
                    fontWeight: 800,
                    color: W.up,
                    backgroundColor: "#E3EBE2",
                    borderRadius: 2,
                    padding: "4px 12px",
                  }}
                >
                  Verified
                </span>
              ) : null}
            </div>
            <div style={{ display: "flex", fontSize: 20, color: W.muted, marginTop: 8, ...MONO }}>{data.senderAddress}</div>
          </div>

          <div style={{ display: "flex", gap: 12, marginTop: 22 }}>
            {[slots, when].filter((t): t is string => Boolean(t)).map((t) => (
              <Pill key={t}>{t}</Pill>
            ))}
          </div>
        </div>
        <OgGiftBox value={live ? data.amount : "For you"} dim={!live} />
      </div>
      <Footer left="Sender and terms are shown before you claim" cta={live ? "Open your gift →" : "View on Base →"} />
    </Frame>
  );
}

// ───────────────────────────── profit card ─────────────────────────────

/** "Up 14.2% on NVDA": a holder's real profit or loss, worked out on the server (lib/og/profit-card-data.ts). */
/** The words around a profit card's percentage, shared by the image and the /gain page. */
export function profitCardWords(data: { kind?: "holding" | "sale" | "portfolio"; count?: number; ticker: string; name: string; gainPct: number }) {
  const up = data.gainPct >= 0;
  const n = data.count ?? 1;
  if (data.kind === "sale") return { heading: `I sold ${data.ticker} at a ${up ? "gain" : "loss"}`, detail: `${data.name} · tokenized stock · one sale on Base, against what I paid` };
  if (data.kind === "portfolio") return { heading: `My stock portfolio is ${up ? "up" : "down"}`, detail: `${n} tokenized stock${n === 1 ? "" : "s"} · from my own buys on Base` };
  return { heading: `I'm ${up ? "up" : "down"} on ${data.ticker}`, detail: `${data.name} · tokenized stock · from my own buys on Base` };
}

export function renderProfitCard(data: {
  kind?: "holding" | "sale" | "portfolio";
  count?: number;
  ticker: string;
  name: string;
  gainPct: number;
  asOf: Date;
}): ReactElement {
  const up = data.gainPct >= 0;
  const pct = `${up ? "+" : "−"}${Math.abs(data.gainPct).toFixed(1)}%`;
  const time = data.asOf.toISOString().slice(0, 16).replace("T", " ");
  const words = profitCardWords(data);
  return (
    <Frame>
      <Brand right="Built on Base" />
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>
        <div style={{ display: "flex", ...SERIF, fontSize: 44, color: W.strong }}>{words.heading}</div>
        <div style={{ display: "flex", fontSize: 140, fontWeight: 700, letterSpacing: -6, marginTop: 4, color: up ? W.up : W.down, ...MONO }}>{pct}</div>
        <div style={{ display: "flex", fontSize: 26, color: W.muted, marginTop: 6 }}>
          {data.kind === "sale" ? words.detail : `${words.detail}, priced ${time} UTC`}
        </div>
      </div>
      <Footer left="Past results don't predict future ones. Not advice." cta={data.kind === "portfolio" ? "Trade stocks with my link →" : "Trade it with my link →"} />
    </Frame>
  );
}
