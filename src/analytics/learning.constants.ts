/**
 * AI Learning Loop thresholds.
 *
 * Activation happens at `ACTIVE_THRESHOLD`. The `PRELIMINARY_THRESHOLD` lets
 * users see early signals on the dashboard (with a "preliminary data" note)
 * without polluting the generation prompt with noise.
 *
 * Rationale for 20: with fewer samples the top-k engagement-rate ranking is
 * dominated by noise (one viral outlier skews everything). 20 gives ~3-4 data
 * points per "bucket" (platform × topic × time-of-day) which is the minimum
 * where imitating the winners starts to beat imitating a random baseline.
 */
export const LEARNING_PRELIMINARY_THRESHOLD = 10;
export const LEARNING_ACTIVE_THRESHOLD = 20;
export const LEARNING_RULES_THRESHOLD = 50;

/** How many top-performing posts to inject as few-shot examples. */
export const LEARNING_EXAMPLE_COUNT = 3;

/** Lookback window for pulling learning candidates (days). */
export const LEARNING_LOOKBACK_DAYS = 90;
