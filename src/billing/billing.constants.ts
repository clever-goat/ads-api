export type Tier = 'free' | 'starter' | 'pro' | 'agency';

export interface TierLimits {
  monthlyPosts: number | null;          // null = unlimited
  monthlyImageGenerations: number | null;
  iterationsPerPost: number;
  connections: number;
  projects: number;
}

export const TIER_LIMITS: Record<Tier, TierLimits> = {
  free: {
    monthlyPosts: 15,
    monthlyImageGenerations: 5,
    iterationsPerPost: 5,
    connections: 2,
    projects: 1,
  },
  starter: {
    monthlyPosts: null,
    monthlyImageGenerations: 50,
    iterationsPerPost: 5,
    connections: 5,
    projects: 3,
  },
  pro: {
    monthlyPosts: null,
    monthlyImageGenerations: null,
    iterationsPerPost: 5,
    connections: 10,
    projects: 10,
  },
  agency: {
    monthlyPosts: null,
    monthlyImageGenerations: null,
    iterationsPerPost: 5,
    connections: -1,
    projects: -1,
  },
};
