/**
 * Keeps visitors in the United States out of the whole app. The country comes only from the platform's
 * own header (see request-country.ts), never from anything the visitor can send.
 *
 * Let through, because blocking them would only break things:
 * - the pages that explain the block, the legal pages and the Documents it links to;
 * - the health check, and the link-preview and search images and files;
 * - calls whose Bearer token is one of our own server secrets (the keeper, cron jobs, admin and MCP keys).
 *   Most routes never look at the token, so a made-up one must not open them;
 * - the hourly live-site check (GitHub machines are in the US), with its own key, and only to read a quote, a
 *   price or the status: it can never reach a route that builds a trade or a gift;
 * - the link-preview and search crawlers by name, which only ever read pages and the share images (/api/og). This can be faked, but a fake
 *   crawler gets read-only pages: every transaction is still checked by the app's own region rules.
 */
export type UsBlock = "page" | "api" | null;

// The United States and its territories, which have country codes of their own.
const US_COUNTRIES = ["US", "PR", "GU", "VI", "AS", "MP", "UM"];
const OPEN_PAGES = ["/not-available", "/terms", "/privacy", "/risk-disclosure", "/restricted-regions", "/docs"];
// App icons and the splash picture are included: Farcaster and Base fetch them from US servers to show the app.
const OPEN_FILES =
  /^\/(robots\.txt|sitemap\.xml|manifest\.webmanifest|manifest\.json|favicon\.ico|favicon-\d+x\d+\.png|opengraph-image|twitter-image|thumbnail-image|(icon|apple-icon)(\.png|\.svg)?|icon-\d+\.png|logo(-1024)?\.(png|svg)|splash\.png|app-thumbnail\.png|\.well-known\/.*)$/;
const CRAWLERS = /googlebot|google-inspectiontool|bingbot|twitterbot|facebookexternalhit|slackbot|discordbot|telegrambot|whatsapp|linkedinbot/i;
// shortcut: Farcaster clients are not listed. Their in-app browser shows the whole app, so a US visitor inside
// Farcaster must be blocked like any other; the cost is that a US-hosted cast-embed fetcher sees the block page.

const bearer = (authorization: string | null | undefined) => /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? "")?.[1];

function isOwnService(authorization: string | null | undefined): boolean {
  const token = bearer(authorization);
  if (!token) return false;
  return [process.env.CRON_SECRET, process.env.KEEPER_RULES_TOKEN, process.env.BASE_NOTIFICATIONS_ADMIN_SECRET, process.env.MCP_API_KEY]
    .some((secret) => secret?.trim() === token);
}

/** Read-only routes the live check calls. Stock quotes on them still meet the separate stock region rule. */
const LIVE_CHECK_ROUTES = /^\/api\/launchpad\/(quote|status|token\/0x[0-9a-fA-F]{40})$/;

function isLiveCheck(pathname: string, method: string, authorization: string | null | undefined): boolean {
  const token = bearer(authorization);
  const key = process.env.LIVE_CHECK_TOKEN?.trim();
  return Boolean(token && key && token === key && method === "GET" && LIVE_CHECK_ROUTES.test(pathname));
}

export function blockForUnitedStates(a: {
  country: string | null;
  pathname: string;
  authorization?: string | null;
  userAgent?: string | null;
  method?: string;
}): UsBlock {
  if (!US_COUNTRIES.includes(a.country ?? "")) return null;
  if (process.env.COMPLIANCE_BLOCK_US === "false") return null;
  const { pathname } = a;
  if (OPEN_FILES.test(pathname) || OPEN_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  const api = pathname === "/api" || pathname.startsWith("/api/");
  if (api) {
    if (pathname === "/api/health") return null;
    if (isOwnService(a.authorization)) return null;
    if (isLiveCheck(pathname, a.method ?? "GET", a.authorization)) return null;
    // X and others fetch preview images from US machines; the image route only draws a picture.
    if (pathname === "/api/og" && CRAWLERS.test(a.userAgent ?? "")) return null;
    return "api";
  }
  if (CRAWLERS.test(a.userAgent ?? "")) return null;
  return "page";
}
