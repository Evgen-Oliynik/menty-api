import { ALGORITHM_VERSION, rankingConfig } from './config.js';
import { rank, score } from './rank.js';
import type {
  Candidate,
  CandidateLink,
  FollowedTopic,
  Profile,
} from './types.js';

const NOW = new Date('2026-12-10T12:00:00Z');
const hoursAgo = (h: number): Date => new Date(NOW.getTime() - h * 3_600_000);

const link = (over: Partial<CandidateLink> = {}): CandidateLink => ({
  topicId: 'sleep',
  parentId: 'health',
  topicName: 'Sleep',
  score: 1,
  ...over,
});

const item = (id: string, over: Partial<Candidate> = {}): Candidate => ({
  id,
  sourceId: `source-${id}`,
  sourceName: `Source ${id}`,
  format: 'read',
  publishedAt: NOW,
  firstSeenAt: NOW,
  durationSec: null,
  readingTimeSec: 300,
  embedding: null,
  links: [link()],
  ...over,
});

const followed = (over: Partial<FollowedTopic> = {}): FollowedTopic => ({
  topicId: 'sleep',
  parentId: 'health',
  weight: 1,
  embedding: null,
  ...over,
});

const profile = (over: Partial<Profile> = {}): Profile => ({
  now: NOW,
  itemLimit: 30,
  followed: [followed()],
  preferredFormats: null,
  hardest: null,
  ...over,
});

const terms = (c: Candidate, p: Profile = profile()) =>
  score(c, p, rankingConfig).terms;

const ids = (candidates: Candidate[], p: Profile = profile()): string[] =>
  rank(candidates, p, rankingConfig).map((r) => r.candidate.id);

describe('placed items', () => {
  it('take their share of the limit, the source cap and the format run', () => {
    const watch = (id: string) =>
      item(id, { format: 'watch', publishedAt: hoursAgo(10) });
    const placed = [
      { sourceId: 'full', format: 'read' as const },
      { sourceId: 'full', format: 'read' as const },
      { sourceId: 'full', format: 'read' as const },
    ];
    const picked = rank(
      [item('a', { sourceId: 'full' }), item('b'), item('c'), watch('w')],
      profile({ itemLimit: 5 }),
      rankingConfig,
      placed,
    );
    expect(picked.map((r) => r.candidate.id)).toEqual(['w', 'b']);
  });

  it('leave no slot when they already fill the limit', () => {
    const placed = [{ sourceId: 'x', format: 'read' as const }];
    expect(
      rank([item('a')], profile({ itemLimit: 1 }), rankingConfig, placed),
    ).toEqual([]);
  });
});

describe('topicId', () => {
  it('is the topic of the best matching link', () => {
    const c = item('a', {
      links: [
        link({ topicId: 'other', parentId: 'sleep', score: 1 }),
        link({ score: 0.9 }),
      ],
    });
    expect(score(c, profile(), rankingConfig).topicId).toBe('sleep');
  });
});

describe('config', () => {
  // A change to any value below must come with a new ALGORITHM_VERSION.
  it('is pinned to the algorithm version', () => {
    expect(ALGORITHM_VERSION).toBe('v1');
    expect(rankingConfig).toEqual({
      weights: {
        topicMatch: 0.4,
        freshness: 0.25,
        similarity: 0.25,
        formatBoost: 0.1,
      },
      topicMatch: {
        followed: 1,
        subtopicOfFollowed: 0.8,
        parentOfFollowed: 0.5,
      },
      candidateWindowDays: { read: 7, watch: 30, listen: 30 },
      excludeInteractedDays: 14,
      freshnessHalfLifeHours: 36,
      similarityRange: { low: 0.7, high: 0.9 },
      maxPerSource: 3,
      maxFormatRun: 2,
      shortItemMinutes: 10,
    });
  });
});

describe('score', () => {
  it('weighs the four terms', () => {
    const c = item('a', { publishedAt: hoursAgo(36), embedding: [1, 0] });
    const p = profile({
      followed: [followed({ embedding: [1, 0] })],
      preferredFormats: ['read'],
    });
    expect(score(c, p, rankingConfig).score).toBeCloseTo(
      0.4 + 0.25 * 0.5 + 0.25 + 0.1,
    );
  });

  describe('topicMatch', () => {
    it.each([
      ['a followed topic', link(), 1],
      [
        'a subtopic of a followed parent',
        link({ topicId: 'naps', parentId: 'sleep' }),
        0.8,
      ],
      [
        'the parent of a followed subtopic',
        link({ topicId: 'health', parentId: null }),
        0.5,
      ],
      ['an unrelated topic', link({ topicId: 'money', parentId: null }), 0],
    ])('rates a link to %s', (_name, l, expected) => {
      expect(terms(item('a', { links: [l] })).topicMatch).toBe(expected);
    });

    it('multiplies by the topic weight and the link score', () => {
      const c = item('a', { links: [link({ score: 0.9 })] });
      const p = profile({ followed: [followed({ weight: 0.5 })] });
      expect(terms(c, p).topicMatch).toBeCloseTo(0.45);
    });

    it('takes the best link', () => {
      const c = item('a', {
        links: [
          link({ score: 0.6 }),
          link({ topicId: 'naps', parentId: 'sleep', score: 1 }),
        ],
      });
      expect(terms(c).topicMatch).toBe(0.8);
    });

    it('names the best directly followed topic only', () => {
      const parentOnly = item('a', {
        links: [link({ topicId: 'health', parentId: null })],
      });
      expect(score(parentOnly, profile(), rankingConfig).followedMatch).toBe(
        null,
      );
      const two = item('b', {
        links: [
          link({ score: 0.85 }),
          link({ topicId: 'focus', topicName: 'Focus', score: 1 }),
        ],
      });
      const p = profile({
        followed: [followed(), followed({ topicId: 'focus' })],
      });
      expect(score(two, p, rankingConfig).followedMatch).toEqual({
        topicId: 'focus',
        topicName: 'Focus',
      });
    });
  });

  describe('freshness', () => {
    it.each([
      [0, 1],
      [36, 0.5],
      [72, 0.25],
      [-5, 1],
    ])('is %d hours old → %d', (age, expected) => {
      expect(
        terms(item('a', { publishedAt: hoursAgo(age) })).freshness,
      ).toBeCloseTo(expected);
    });

    it('uses first_seen_at when there is no published_at', () => {
      const c = item('a', { publishedAt: null, firstSeenAt: hoursAgo(36) });
      expect(terms(c).freshness).toBeCloseTo(0.5);
    });
  });

  describe('similarity', () => {
    /** A unit vector whose cosine with [1, 0] is `cos`. */
    const at = (cos: number) => [cos, Math.sqrt(1 - cos * cos)];
    const p = profile({ followed: [followed({ embedding: [1, 0] })] });

    it.each([
      [0.5, 0],
      [0.7, 0],
      [0.8, 0.5],
      [0.9, 1],
      [0.99, 1],
    ])('rescales cosine %d to %d', (cos, expected) => {
      expect(
        terms(item('a', { embedding: at(cos) }), p).similarity,
      ).toBeCloseTo(expected);
    });

    it('takes the closest followed topic', () => {
      const two = profile({
        followed: [
          followed({ embedding: [0, 1] }),
          followed({ topicId: 'focus', embedding: [1, 0] }),
        ],
      });
      expect(
        terms(item('a', { embedding: at(0.8) }), two).similarity,
      ).toBeCloseTo(0.5);
    });

    it('is 0 without an embedding on either side', () => {
      expect(terms(item('a'), p).similarity).toBe(0);
      expect(terms(item('a', { embedding: [1, 0] })).similarity).toBe(0);
    });
  });

  describe('formatBoost', () => {
    it.each([
      [['watch'] as const, 1],
      [['read'] as const, 0],
      [[] as const, 0],
      [null, 0],
    ])('with preferred %j is %d', (preferredFormats, expected) => {
      const c = item('a', { format: 'watch' });
      expect(terms(c, profile({ preferredFormats })).formatBoost).toBe(
        expected,
      );
    });
  });
});

describe('rank', () => {
  /** An item that ranks by age: the older, the lower. */
  const aged = (id: string, age: number, over: Partial<Candidate> = {}) =>
    item(id, { publishedAt: hoursAgo(age), ...over });

  it('stops at the item limit', () => {
    const candidates = [aged('c', 3), aged('a', 1), aged('b', 2)];
    expect(ids(candidates, profile({ itemLimit: 2 }))).toEqual(['a', 'b']);
  });

  it('returns nothing for no candidates', () => {
    expect(ids([])).toEqual([]);
  });

  it('takes at most 3 items from one source', () => {
    const same = [1, 2, 3, 4, 5].map((n) =>
      aged(`s${n}`, n, { sourceId: 'one' }),
    );
    expect(ids([...same, aged('other', 9)])).toEqual([
      's1',
      's2',
      's3',
      'other',
    ]);
  });

  describe('format run', () => {
    it('does not put 3 of one format in a row while another remains', () => {
      const candidates = [
        aged('r1', 1),
        aged('r2', 2),
        aged('r3', 3),
        aged('r4', 4),
        aged('w1', 20, { format: 'watch' }),
      ];
      expect(ids(candidates)).toEqual(['r1', 'r2', 'w1', 'r3', 'r4']);
    });

    it('lets the run go on when only that format is left', () => {
      const candidates = [1, 2, 3, 4].map((n) => aged(`r${n}`, n));
      expect(ids(candidates)).toEqual(['r1', 'r2', 'r3', 'r4']);
    });

    it('ignores another format whose source is full', () => {
      const one = { sourceId: 'one' };
      const candidates = [
        aged('w1', 1, { ...one, format: 'watch' }),
        aged('w2', 2, { ...one, format: 'watch' }),
        aged('r1', 3, one),
        aged('r2', 4),
        aged('r3', 5),
        aged('r4', 6),
        aged('w3', 30, { ...one, format: 'watch' }),
      ];
      expect(ids(candidates)).toEqual(['w1', 'w2', 'r1', 'r2', 'r3', 'r4']);
    });
  });

  describe('tie-break', () => {
    // Both ages are in the future, so freshness is 1 and the scores are equal.
    it('puts the newer published_at first', () => {
      expect(ids([aged('a', -1), aged('b', -2)])).toEqual(['b', 'a']);
    });

    it('puts an undated item after a dated one', () => {
      expect(ids([item('a', { publishedAt: null }), aged('b', 0)])).toEqual([
        'b',
        'a',
      ]);
    });

    it('falls back to the content item id', () => {
      expect(ids([item('b'), item('c'), item('a')])).toEqual(['a', 'b', 'c']);
      const undated = { publishedAt: null };
      expect(ids([item('b', undated), item('a', undated)])).toEqual(['a', 'b']);
    });
  });

  it('orders a fixed input', () => {
    const p = profile({
      followed: [followed({ embedding: [1, 0] })],
      preferredFormats: ['listen'],
    });
    const candidates = [
      // 0.2 + 0.125 = 0.325
      aged('parent', 36, {
        links: [link({ topicId: 'health', parentId: null })],
      }),
      // 0.4 + 0.25 = 0.65
      aged('read-new', 0, { sourceId: 'one' }),
      // 0.4 + 0.125 = 0.525
      aged('read-old', 36, { sourceId: 'one' }),
      // 0.4 + 0.0625 = 0.4625
      aged('read-older', 72, { sourceId: 'one' }),
      // 0.4 + 0.25 × 0.5^3 = 0.43125, the fourth of its source
      aged('read-fourth', 108, { sourceId: 'one' }),
      // 0.32 + 0.25 = 0.57
      aged('subtopic', 0, {
        links: [link({ topicId: 'naps', parentId: 'sleep' })],
      }),
      // 0.4 + 0.125 + 0.1 = 0.625
      aged('listen', 36, { format: 'listen' }),
      // 0.4 + 0.125 + 0.25 = 0.775
      aged('similar', 36, { format: 'watch', embedding: [1, 0] }),
    ];
    expect(ids(candidates, p)).toEqual([
      'similar',
      'read-new',
      'listen',
      'subtopic',
      'read-old',
      // A third read in a row: only reads are left by now.
      'read-older',
      'parent',
    ]);
  });
});
