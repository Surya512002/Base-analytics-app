import type { DayStats } from "@/lib/types/wallet";

export const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export interface HeatmapColumn {
  days: (DayStats | null)[];
  monthLabel: string | null;
}

export interface HeatmapMonthLabel {
  label: string;
  left: number;
  columnIndex: number;
}
