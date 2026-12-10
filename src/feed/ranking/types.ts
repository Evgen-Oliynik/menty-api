export type Format = 'read' | 'watch' | 'listen';

export type Hardest = 'morning' | 'daytime' | 'evening' | 'late_night';

/** A topic link of a candidate item. */
export interface CandidateLink {
  topicId: string;
  /** The topic's parent, when it is a subtopic. */
  parentId: string | null;
  topicName: string;
  /** `content_item_topics.score`. */
  score: number;
}

/** An item that already passed the FR-20 filters. */
export interface Candidate {
  id: string;
  sourceId: string;
  sourceName: string;
  format: Format;
  publishedAt: Date | null;
  firstSeenAt: Date;
  durationSec: number | null;
  readingTimeSec: number | null;
  embedding: readonly number[] | null;
  links: readonly CandidateLink[];
}

export interface FollowedTopic {
  topicId: string;
  parentId: string | null;
  /** `user_topics.weight`. */
  weight: number;
  embedding: readonly number[] | null;
}

export interface Profile {
  /** The current time: ranking never reads a clock. */
  now: Date;
  itemLimit: number;
  followed: readonly FollowedTopic[];
  /** `user_settings.preferred_formats`; null or empty when none. */
  preferredFormats: readonly Format[] | null;
  /** Q5; null or `not_sure` when the user did not say. */
  hardest: Hardest | 'not_sure' | null;
}

/** An item already in the feed before ranking: a rebuild's done and hidden ones. */
export interface PlacedItem {
  sourceId: string;
  format: Format;
}

export interface RankedItem {
  candidate: Candidate;
  score: number;
  terms: {
    topicMatch: number;
    freshness: number;
    similarity: number;
    formatBoost: number;
  };
  /** The topic of the link behind `topicMatch`: `feed_items.topic_id`. */
  topicId: string | null;
  /** The best link to a followed topic itself, if any: the `topic` template. */
  followedMatch: { topicId: string; topicName: string } | null;
}
