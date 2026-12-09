import type { OccasionTemplate, CardTheme } from "./voucher-types";

export const USDC_PRESETS = [
  { label: "$1", total: "1", cards: "1" },
  { label: "$5", total: "5", cards: "5" },
  { label: "$10", total: "10", cards: "10" },
  { label: "$25", total: "25", cards: "25" },
] as const;

export const ETH_PRESETS = [
  { label: "0.001", total: "0.001", cards: "1" },
  { label: "0.005", total: "0.005", cards: "5" },
  { label: "0.01", total: "0.01", cards: "10" },
  { label: "0.025", total: "0.025", cards: "25" },
] as const;

export const STOCK_PRESETS = [
  { label: "0.1 token", total: "0.1", cards: "1" },
  { label: "0.5 token", total: "0.5", cards: "1" },
  { label: "1 token", total: "1", cards: "1" },
  { label: "2 tokens", total: "2", cards: "2" },
  { label: "5 tokens", total: "5", cards: "5" },
] as const;

export const QUICK_CARD_PRESETS = [1, 5, 10, 25] as const;

export const CARD_THEME_OPTIONS: Array<{
  id: CardTheme;
  label: string;
  gradient: string;
  borderColor: string;
  accentColor: string;
}> = [
  {
    id: "base-blue",
    label: "Base Blue",
    gradient: "linear-gradient(135deg, #0B1F4D 0%, #0B3190 45%, #080c1d 100%)",
    borderColor: "rgba(20, 184, 166, 0.45)",
    accentColor: "#0B1F4D",
  },
  {
    id: "midnight",
    label: "Midnight",
    gradient: "linear-gradient(135deg, #1e293b 0%, #0f172a 45%, #020617 100%)",
    borderColor: "rgba(148, 163, 184, 0.3)",
    accentColor: "#94a3b8",
  },
  {
    id: "stock",
    label: "Stock",
    gradient: "linear-gradient(135deg, #0B1F4D 0%, #0B1F4D 45%, #09182b 100%)",
    borderColor: "rgba(20, 184, 166, 0.4)",
    accentColor: "#14B8A6",
  },
  {
    id: "mint",
    label: "Mint",
    gradient: "linear-gradient(135deg, #064e3b 0%, #065f46 45%, #022c22 100%)",
    borderColor: "rgba(16, 185, 129, 0.4)",
    accentColor: "#10b981",
  },
];

export const OCCASION_TEMPLATES: OccasionTemplate[] = [
  {
    id: "gm",
    label: "GM",
    emoji: "☀️",
    message: "gm! Building on Base together 🔵",
    theme: "base-blue",
  },
  {
    id: "birthday",
    label: "Birthday",
    emoji: "🎂",
    message: "Happy Birthday! Enjoy your onchain gift 🎂",
    theme: "mint",
  },
  {
    id: "thankyou",
    label: "Thank you",
    emoji: "🙏",
    message: "Thank you for your support and partnership! 💙",
    theme: "base-blue",
  },
  {
    id: "welcome",
    label: "Welcome",
    emoji: "👋",
    message: "Welcome to Base & onchain finance 🚀",
    theme: "stock",
  },
  {
    id: "team",
    label: "Team split",
    emoji: "👥",
    message: "Team reward & onchain milestone split 🎉",
    theme: "midnight",
  },
];

export const VOUCHER_VIEW_TABS = [
  ["create", "Send"],
  ["redeem", "Receive"],
  ["mine", "My gifts"],
] as const;
