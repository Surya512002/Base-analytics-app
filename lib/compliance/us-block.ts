/**
 * Keeps visitors in the United States out of the whole app. The country comes only from the platform's
 * own header (see request-country.ts), never from anything the visitor can send.
 *
 * Let through, because blocking them would only break things:
 * - the pages that explain the block, the legal pages and the Documents it links to;
 * - the health check, and the link-preview and search images and files;
 * - calls that carry a Bearer token, which are our own services (the keeper, cron jobs, webhooks) and which
 *   every route checks for itself. A US visitor gains nothing from adding one: the routes refuse a bad token;
 * - the link-preview and search crawlers by name, which only ever read pages. This can be faked, but a fake
 *   crawler gets read-only pages: every transaction is still checked by the app's own region rules.
 */
export type UsBlock = "page" | "api" | null;

// The United States and its territories, which have country codes of their own.
const US_COUNTRIES = ["US", "PR", "GU", "VI", "AS", "MP", "UM"];
const OPEN_PAGES = ["/not-available", "/terms", "/privacy", "/risk-disclosure", "/restricted-regions", "/docs"];
const OPEN_FILES = /^\/(robots\.txt|sitemap\.xml|manifest\.webmanifest|favicon\.ico|opengraph-image|twitter-image|thumbnail-image|icon|apple-icon|\.well-known\/.*)$/;
const CRAWLERS = /googlebot|google-inspectiontool|bingbot|twitterbot|facebookexternalhit|slackbot|discordbot|telegrambot|whatsapp|linkedinbot/i;
// shortcut: Farcaster clients are not listed. Their in-app browser shows the whole app, so a US visitor inside
// Farcaster must be blocked like any other; the cost is that a US-hosted cast-embed fetcher sees the block page.

export function blockForUnitedStates(a: {
  country: string | null;
  pathname: string;
  authorization?: string | null;
  userAgent?: string | null;
}): UsBlock {
  if (!US_COUNTRIES.includes(a.country ?? "")) return null;
  if (process.env.COMPLIANCE_BLOCK_US === "false") return null;
  const { pathname } = a;
  if (OPEN_FILES.test(pathname) || OPEN_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  const api = pathname === "/api" || pathname.startsWith("/api/");
  if (api) {
    if (pathname === "/api/health") return null;
    if (/^Bearer\s+\S+/i.test(a.authorization ?? "")) return null;
    return "api";
  }
  if (CRAWLERS.test(a.userAgent ?? "")) return null;
  return "page";
}
