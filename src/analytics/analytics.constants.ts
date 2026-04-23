export const QUEUE_COLLECT_METRICS = 'collect-metrics';

/** Age buckets (in hours from publish time) where we expect to (re)collect metrics. */
export const METRIC_COLLECTION_WINDOWS_HOURS = [1, 6, 24, 24 * 7, 24 * 30];

/** Grace period around each bucket — we'll collect if current age is within ±this. */
export const METRIC_COLLECTION_GRACE_HOURS = 1;

/** Stop collecting metrics after this age (diminishing returns). */
export const METRIC_COLLECTION_MAX_AGE_DAYS = 35;
