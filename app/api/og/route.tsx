import { ImageResponse } from "next/og";
import { homeShareImage } from "@/lib/og/home-share";
import { renderOgTokenCard } from "@/lib/og/render-token-card";
import { tokenCardData } from "@/lib/og/token-card-data";
import { OG_SIZE } from "@/lib/og/types";
import { renderIndexCard, renderProfitCard, renderSectionCard } from "@/lib/og/share-cards";
import { profitCardData } from "@/lib/og/profit-card-data";
import { limitByIp } from "@/lib/api/rate-limit";
import { decodeIndex } from "@/lib/stocks/index-link";
import { isOgSection } from "@/lib/og/sections";
import { ogFonts } from "@/lib/og/og-fonts";

export const runtime = "nodejs";

/** Short-lived: the image carries live prices and the time they were read. */
const CACHE = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";

/**
 * GET /api/og?v=token&addr=0x… draws a token card from live data, ?v=<section> that section's
 * fixed image, ?v=profit&ref=0x…&s=NVDAc a holder's real profit on one stock
 * (worked out here, percent only), and ?v=index&mix=… a shared stock index (official stocks and numbers only). Every other request, including old links that carried their own numbers, gets the
 * home image.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const section = params.get("v");
  if (isOgSection(section)) {
    return new ImageResponse(renderSectionCard(section), {
      ...OG_SIZE,
      fonts: ogFonts(),
      headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" },
    });
  }
  const shared = section === "index" ? decodeIndex(params) : null;
  if (shared) {
    return new ImageResponse(renderIndexCard(shared), {
      ...OG_SIZE,
      fonts: ogFonts(),
      headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" },
    });
  }
  if (section === "profit") {
    // Each new card reads a wallet's whole trade history.
    const limited = await limitByIp(request, "og-profit", 30);
    if (limited) return limited;
    const profit = await profitCardData(params.get("ref") ?? "", params.get("s") ?? "", params.get("tx") ?? "");
    if (profit) return new ImageResponse(renderProfitCard(profit), { ...OG_SIZE, fonts: ogFonts(), headers: { "Cache-Control": CACHE } });
  }
  const address = params.get("v") === "token" ? params.get("addr") : null;
  const data = address && /^0x[0-9a-fA-F]{40}$/.test(address) ? await tokenCardData(address) : null;

  if (data) return new ImageResponse(renderOgTokenCard(data), { ...OG_SIZE, fonts: ogFonts(), headers: { "Cache-Control": CACHE } });
  const home = await homeShareImage();
  home.headers.set("Cache-Control", CACHE);
  return home;
}
