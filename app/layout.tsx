import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Inter, JetBrains_Mono, Newsreader } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { getAppUrl, appOgImage } from "@/lib/constants/app-url";

const figtree = localFont({
  src: "../public/fonts/figtree-latin.woff2",
  variable: "--font-figtree",
  display: "swap",
  weight: "300 900",
});

// Headings: Archivo 700, semi-expanded (SIL Open Font License, from Google Fonts). One static
// file covers every heading weight so the browser never fakes a bolder one.
const archivo = localFont({
  src: "../public/fonts/archivo-latin.woff2",
  variable: "--font-archivo",
  display: "swap",
  weight: "400 900",
});

// Parchment ledger look (owner's pick 2026-12-11): an editorial serif for headlines, Inter for the
// interface and JetBrains Mono for every price and figure. next/font serves them from this site.
const newsreader = Newsreader({ subsets: ["latin"], variable: "--font-newsreader", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap" });

const APP_URL = getAppUrl();
const OG_IMAGE = appOgImage();

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F5F3EE" },
    { media: "(prefers-color-scheme: dark)", color: "#161412" },
  ],
};

export const metadata: Metadata = {
  title: "Base Analytics — Tokenized stocks on Base, made simple",
  description:
    "Explore, swap, borrow against and gift tokenized stocks on Base — non-custodial, with live onchain data. Not financial advice.",
  metadataBase: new URL(APP_URL),
  manifest: "/manifest.json",
  applicationName: "Base Analytics",
  openGraph: {
    title: "Base Analytics — Tokenized stocks on Base, made simple",
    description:
      "Explore, swap, borrow against and gift tokenized stocks on Base. Non-custodial, with live onchain data.",
    url: APP_URL,
    siteName: "Base Analytics",
    images: [
      {
        url: OG_IMAGE,
        width: 1200,
        height: 630,
        alt: "Base Analytics — Tokenized stocks on Base, made simple",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Base Analytics — Tokenized stocks on Base, made simple",
    description:
      "Explore, swap, borrow against and gift tokenized stocks on Base. Non-custodial, with live onchain data.",
    images: [OG_IMAGE],
  },
  other: {
    "fc:frame": JSON.stringify({
      version: "next",
      imageUrl: OG_IMAGE,
      button: {
        title: "Launch Base Analytics",
        action: {
          type: "launch_frame",
          name: "Base Analytics",
          url: APP_URL,
          splashImageUrl: `${APP_URL}/splash.png`,
          splashBackgroundColor: "#F5F3EE",
        },
      },
    }),
    "fc:frame:image": OG_IMAGE,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${archivo.variable} ${newsreader.variable} ${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://auth.farcaster.xyz" />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("theme");var isDark=t==="dark"||(t==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);if(isDark){document.documentElement.classList.add("dark");document.documentElement.setAttribute("data-theme","dark");}else{document.documentElement.classList.remove("dark");document.documentElement.setAttribute("data-theme","light");}if(location.pathname==="/"&&/[?&](tab|card|cardId|voucher|c)=|#(.*&)?(id|card)=/.test(location.search+location.hash))document.documentElement.setAttribute("data-deeplink","");}catch(e){}})();`,
          }}
        />
      </head>
      <body className="min-w-0 w-full bg-[var(--background)] text-[var(--foreground)] antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
