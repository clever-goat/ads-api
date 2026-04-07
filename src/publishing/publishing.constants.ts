/**
 * Bull queue names and default job options for the publishing pipeline.
 */

export const QUEUE_PLAN_CALENDAR = 'plan-calendar';
export const QUEUE_GENERATE_POST = 'generate-post';
export const QUEUE_FACEBOOK_PUBLISH = 'facebook-publish';
export const QUEUE_LINKEDIN_PUBLISH = 'linkedin-publish';

export const ALL_PUBLISH_QUEUES = [
  QUEUE_FACEBOOK_PUBLISH,
  QUEUE_LINKEDIN_PUBLISH,
];

export const PLATFORM_TO_QUEUE: Record<string, string> = {
  facebook: QUEUE_FACEBOOK_PUBLISH,
  linkedin: QUEUE_LINKEDIN_PUBLISH,
};

export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 60_000, // 1min → 2min → 4min
  },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};
