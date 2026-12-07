
export const SHARE_HASHTAGS = "#Base #DeFi #Onchain";

export function getReferralCode(a: string): string {
  return a.slice(2, 10).toUpperCase();
}

export function buildTokenShareText(symbol: string, name: string): string {
  return `$${symbol} on Base — ${name}\n\nTrade on Base Analytics: Uniswap + Aerodrome in-app, USD swap quotes, explore rails. No tab-hopping.`;
}

export function warpcast(text: string, embedUrl?: string): string {
  const params = new URLSearchParams();
  params.set("text", text);
  if (embedUrl) {
    params.append("embeds[]", embedUrl);
  }
  return `https://warpcast.com/~/compose?${params.toString()}`;
}

export function twitterShare(text: string, url?: string): string {
  const full = url ? `${text}\n\n${url}` : text;
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(full)}`;
}
