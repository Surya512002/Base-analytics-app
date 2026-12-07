export const CHECK_IN_TRACK_DAYS = 7;

/**
 * Weekly streak bonus PP on consecutive daily check-ins.
 * Day 1 = 10 → Day 7 = 100 (+15 per day). Resets after day 7.
 */
export const BASE_STREAK_PP = 10;
export const PP_PER_STREAK_DAY = 15;

export type TrackDayStatus = "done" | "today" | "upcoming";

export function weeklyStreakBonusPP(cycleDay: number): number {
  const d = Math.max(1, Math.min(cycleDay, CHECK_IN_TRACK_DAYS));
  return BASE_STREAK_PP + (d - 1) * PP_PER_STREAK_DAY;
}

/** Which tier in the 7-day check-in cycle pays out for today's check-in. */
export function rewardDayForToday(streak: number, checkedToday: boolean): number {
  const nextStreak = checkedToday ? streak : streak + 1;
  if (nextStreak <= 0) return 1;
  return ((nextStreak - 1) % CHECK_IN_TRACK_DAYS) + 1;
}

/** Map absolute on-chain streak onto the current 1–7 cycle position. */
export function cycleDayFromStreak(streak: number): number {
  if (streak <= 0) return 0;
  const mod = streak % CHECK_IN_TRACK_DAYS;
  return mod === 0 ? CHECK_IN_TRACK_DAYS : mod;
}

/** 7-day weekly bonus track — driven by consecutive on-chain check-ins. */
export function getTrackDayStatuses(
  streak: number,
  checkedToday: boolean
): TrackDayStatus[] {
  const cycleStreak = cycleDayFromStreak(streak);

  return Array.from({ length: CHECK_IN_TRACK_DAYS }, (_, i) => {
    const day = i + 1;
    if (checkedToday) {
      if (day <= cycleStreak) return "done";
      return "upcoming";
    }
    if (day <= cycleStreak) return "done";
    if (day === cycleStreak + 1 || (cycleStreak === 0 && day === 1)) return "today";
    return "upcoming";
  });
}
