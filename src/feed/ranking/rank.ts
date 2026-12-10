import type { RankingConfig } from './config.js';
import type { Candidate, PlacedItem, Profile, RankedItem } from './types.js';

const HOUR_MS = 3_600_000;

const cosine = (a: readonly number[], b: readonly number[]): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] ** 2;
    nb += b[i] ** 2;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
};

const topicMatch = (
  c: Candidate,
  p: Profile,
  cfg: RankingConfig,
): {
  value: number;
  topicId: string | null;
  followed: RankedItem['followedMatch'];
} => {
  let value = 0;
  let topicId: string | null = null;
  let followed: RankedItem['followedMatch'] = null;
  let followedValue = 0;
  for (const link of c.links) {
    for (const f of p.followed) {
      const factor =
        f.topicId === link.topicId
          ? cfg.topicMatch.followed
          : f.topicId === link.parentId
            ? cfg.topicMatch.subtopicOfFollowed
            : f.parentId === link.topicId
              ? cfg.topicMatch.parentOfFollowed
              : 0;
      if (factor === 0) continue;
      const v = factor * f.weight * link.score;
      if (v > value) {
        value = v;
        topicId = link.topicId;
      }
      if (f.topicId === link.topicId && v > followedValue) {
        followedValue = v;
        followed = { topicId: link.topicId, topicName: link.topicName };
      }
    }
  }
  return { value, topicId, followed };
};

const freshness = (c: Candidate, now: Date, cfg: RankingConfig): number => {
  const from = (c.publishedAt ?? c.firstSeenAt).getTime();
  const ageHours = Math.max(0, now.getTime() - from) / HOUR_MS;
  return 0.5 ** (ageHours / cfg.freshnessHalfLifeHours);
};

const similarity = (c: Candidate, p: Profile, cfg: RankingConfig): number => {
  if (!c.embedding) return 0;
  let best = -1;
  for (const f of p.followed) {
    if (f.embedding) best = Math.max(best, cosine(c.embedding, f.embedding));
  }
  if (best < 0) return 0;
  const { low, high } = cfg.similarityRange;
  return Math.min(1, Math.max(0, (best - low) / (high - low)));
};

export const score = (
  c: Candidate,
  p: Profile,
  cfg: RankingConfig,
): RankedItem => {
  const match = topicMatch(c, p, cfg);
  const terms = {
    topicMatch: match.value,
    freshness: freshness(c, p.now, cfg),
    similarity: similarity(c, p, cfg),
    formatBoost: p.preferredFormats?.includes(c.format) ? 1 : 0,
  };
  const w = cfg.weights;
  return {
    candidate: c,
    score:
      w.topicMatch * terms.topicMatch +
      w.freshness * terms.freshness +
      w.similarity * terms.similarity +
      w.formatBoost * terms.formatBoost,
    terms,
    topicId: match.topicId,
    followedMatch: match.followed,
  };
};

/** Higher score first, then newer `published_at` (none is oldest), then id. */
const byRank = (a: RankedItem, b: RankedItem): number => {
  if (a.score !== b.score) return b.score - a.score;
  const ta = a.candidate.publishedAt?.getTime() ?? -Infinity;
  const tb = b.candidate.publishedAt?.getTime() ?? -Infinity;
  if (ta !== tb) return ta > tb ? -1 : 1;
  return a.candidate.id < b.candidate.id
    ? -1
    : a.candidate.id > b.candidate.id
      ? 1
      : 0;
};

/**
 * Scores the candidates and picks the feed (FR-21, FR-22). Pure: no database,
 * no clock (`profile.now`). `placed` items already take their share of the
 * limit, the source cap and the format run; only the new picks are returned.
 */
export const rank = (
  candidates: readonly Candidate[],
  profile: Profile,
  cfg: RankingConfig,
  placed: readonly PlacedItem[] = [],
): RankedItem[] => {
  let remaining = candidates.map((c) => score(c, profile, cfg)).sort(byRank);
  const picked: RankedItem[] = [];
  const perSource = new Map<string, number>();
  const run: PlacedItem[] = [...placed];
  for (const { sourceId } of placed) {
    perSource.set(sourceId, (perSource.get(sourceId) ?? 0) + 1);
  }

  while (run.length < profile.itemLimit) {
    // An item whose source is full can never come back.
    remaining = remaining.filter(
      (r) => (perSource.get(r.candidate.sourceId) ?? 0) < cfg.maxPerSource,
    );
    const tail = run.slice(-cfg.maxFormatRun);
    const runFormat =
      tail.length === cfg.maxFormatRun &&
      tail.every((p) => p.format === tail[0].format)
        ? tail[0].format
        : null;
    const otherFormat =
      runFormat !== null &&
      remaining.some((r) => r.candidate.format !== runFormat);
    const index = remaining.findIndex(
      (r) => !(otherFormat && r.candidate.format === runFormat),
    );
    if (index === -1) break;
    const [item] = remaining.splice(index, 1);
    picked.push(item);
    run.push(item.candidate);
    const id = item.candidate.sourceId;
    perSource.set(id, (perSource.get(id) ?? 0) + 1);
  }
  return picked;
};
