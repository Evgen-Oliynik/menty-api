import { rankingConfig } from './config.js';
import type { Candidate, Hardest, Profile, RankedItem } from './types.js';

export const TEMPLATES = ['hardest', 'topic', 'format'] as const;
export type Template = (typeof TEMPLATES)[number];
export type UsedSoFar = Record<Template, number>;

export interface Reason {
  /** `null` for the fallback, which is not counted. */
  template: Template | null;
  text: string;
}

const HARDEST_WORDS: Record<Hardest, string> = {
  morning: 'mornings',
  daytime: 'days',
  evening: 'evenings',
  late_night: 'late nights',
};

const VERB = { read: 'read', watch: 'watch', listen: 'listen' } as const;

const lengthSec = (c: Candidate): number | null =>
  (c.format === 'read' ? c.readingTimeSec : c.durationSec) ?? null;

/** "An eight", "an eleven", "an eighteen", "an eighty-…". */
const article = (minutes: number): 'A' | 'An' =>
  [8, 11, 18].includes(minutes) || (minutes >= 80 && minutes <= 89)
    ? 'An'
    : 'A';

export const newUsed = (): UsedSoFar => ({ hardest: 0, topic: 0, format: 0 });

/**
 * "Why this" (FR-25, FR-26): the applicable template used least so far in the
 * feed; ties go to `hardest`, `topic`, `format`. The caller counts the result.
 */
export const reason = (
  item: RankedItem,
  profile: Profile,
  usedSoFar: UsedSoFar,
): Reason => {
  const c = item.candidate;
  const sec = lengthSec(c);
  const minutes = sec === null ? null : Math.max(1, Math.round(sec / 60));
  const text: Partial<Record<Template, string>> = {};

  const hardest = profile.hardest;
  if (
    hardest &&
    hardest !== 'not_sure' &&
    sec !== null &&
    sec <= rankingConfig.shortItemMinutes * 60
  ) {
    text.hardest = `You said ${HARDEST_WORDS[hardest]} are the hardest. This is a short ${VERB[c.format]}.`;
  }
  if (item.followedMatch) {
    text.topic = `Because you follow ${item.followedMatch.topicName}.`;
  }
  if (minutes !== null && profile.preferredFormats?.includes(c.format)) {
    text.format = `${article(minutes)} ${minutes}-minute ${VERB[c.format]}, like you asked.`;
  }

  let best: Template | null = null;
  for (const t of TEMPLATES) {
    if (text[t] === undefined) continue;
    if (best === null || usedSoFar[t] < usedSoFar[best]) best = t;
  }
  if (best === null)
    return { template: null, text: `Fresh from ${c.sourceName}.` };
  return { template: best, text: text[best]! };
};

/** The reasons of a whole feed, in order. */
export const reasons = (
  items: readonly RankedItem[],
  profile: Profile,
): string[] => {
  const used = newUsed();
  return items.map((item) => {
    const r = reason(item, profile, used);
    if (r.template) used[r.template]++;
    return r.text;
  });
};
