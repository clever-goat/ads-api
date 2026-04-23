export type Tier = 'free' | 'starter' | 'pro' | 'agency';

export interface TierLimits {
  monthlyPosts: number | null;          // null = unlimited
  monthlyImageGenerations: number | null;
  /**
   * Soft daily abuse caps on AI generation — `null` means no daily cap
   * (free tier doesn't need one because its monthly cap is already 15).
   * These complement the monthly caps: a compromised Pro account can't
   * burn 10k generations in a single afternoon even though "monthly" is
   * unlimited. Realistic users stay well under the daily cap.
   */
  dailyPosts: number | null;
  dailyImageGenerations: number | null;
  iterationsPerPost: number;
  connections: number;
  projects: number;
  calendarIntelligence: boolean;        // AI-driven scheduling (Pro+)
  autopilot: boolean;                   // auto-approve and auto-publish (Pro+)
}

export const TIER_LIMITS: Record<Tier, TierLimits> = {
  free: {
    monthlyPosts: 15,
    monthlyImageGenerations: 5,
    dailyPosts: null,                   // monthly cap is tight enough
    dailyImageGenerations: null,
    iterationsPerPost: 5,
    connections: 2,
    projects: 1,
    calendarIntelligence: false,
    autopilot: false,
  },
  starter: {
    monthlyPosts: null,
    monthlyImageGenerations: 50,
    dailyPosts: 50,
    dailyImageGenerations: null,        // already monthly-capped
    iterationsPerPost: 5,
    connections: 5,
    projects: 3,
    calendarIntelligence: false,
    autopilot: false,
  },
  pro: {
    monthlyPosts: null,
    monthlyImageGenerations: null,
    dailyPosts: 200,
    dailyImageGenerations: 100,
    iterationsPerPost: 5,
    connections: 10,
    projects: 10,
    calendarIntelligence: true,
    autopilot: true,
  },
  agency: {
    monthlyPosts: null,
    monthlyImageGenerations: null,
    dailyPosts: 1000,
    dailyImageGenerations: 400,
    iterationsPerPost: 5,
    connections: -1,
    projects: -1,
    calendarIntelligence: true,
    autopilot: true,
  },
};
