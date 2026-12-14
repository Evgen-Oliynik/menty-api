/**
 * Every weight and window of the feed ranking (FR-21, FR-22). Changing a value
 * here changes `ALGORITHM_VERSION`; `rank.spec.ts` pins both together. So does
 * a change to what the builder lets in (`v2`: the quiz answers hide items).
 */
export const ALGORITHM_VERSION = 'v2';

export const rankingConfig = {
  weights: {
    topicMatch: 0.4,
    freshness: 0.25,
    similarity: 0.25,
    formatBoost: 0.1,
  },
  /** `topicMatch` factor by how the item's topic relates to a followed one. */
  topicMatch: { followed: 1, subtopicOfFollowed: 0.8, parentOfFollowed: 0.5 },
  /** FR-20: how old a candidate may be, by `published_at` or `first_seen_at`. */
  candidateWindowDays: { read: 7, watch: 30, listen: 30 },
  /** FR-20: items seen, done or hidden this recently are left out. */
  excludeInteractedDays: 14,
  /** `freshness = 0.5 ^ (ageHours / halfLifeHours)`. */
  freshnessHalfLifeHours: 36,
  /** Cosine range rescaled to [0, 1] for `similarity`. */
  similarityRange: { low: 0.7, high: 0.9 },
  maxPerSource: 3,
  /** Longest run of one format, while another format is still available. */
  maxFormatRun: 2,
  /** The `hardest` template applies to items up to this long. */
  shortItemMinutes: 10,
} as const;

export type RankingConfig = typeof rankingConfig;
