import { newUsed, reason, reasons } from './reason.js';
import type { Candidate, Profile, RankedItem } from './types.js';

const ranked = (
  over: Partial<Candidate> = {},
  followedTopic: string | null = 'Sleep',
): RankedItem => ({
  candidate: {
    id: 'a',
    sourceId: 's',
    sourceName: 'Calm Weekly',
    format: 'read',
    publishedAt: null,
    firstSeenAt: new Date('2026-12-10T12:00:00Z'),
    durationSec: null,
    readingTimeSec: 300,
    embedding: null,
    links: [],
    ...over,
  },
  score: 0,
  terms: { topicMatch: 0, freshness: 0, similarity: 0, formatBoost: 0 },
  topicId: null,
  followedMatch:
    followedTopic === null ? null : { topicId: 't', topicName: followedTopic },
});

const profile = (over: Partial<Profile> = {}): Profile => ({
  now: new Date('2026-12-10T12:00:00Z'),
  itemLimit: 30,
  followed: [],
  preferredFormats: ['read'],
  hardest: 'evening',
  ...over,
});

const used = (hardest = 0, topic = 0, format = 0) => ({
  hardest,
  topic,
  format,
});

describe('reason', () => {
  describe('hardest', () => {
    it.each([
      ['morning', 'mornings'],
      ['daytime', 'days'],
      ['evening', 'evenings'],
      ['late_night', 'late nights'],
    ] as const)('names Q5 %s', (hardest, words) => {
      expect(reason(ranked(), profile({ hardest }), newUsed())).toEqual({
        template: 'hardest',
        text: `You said ${words} are the hardest. This is a short read.`,
      });
    });

    it.each(['not_sure', null] as const)(
      'does not apply to Q5 %s',
      (hardest) => {
        expect(reason(ranked(), profile({ hardest }), newUsed()).template).toBe(
          'topic',
        );
      },
    );

    it.each([
      [600, 'hardest'],
      [601, 'topic'],
      [null, 'topic'],
    ])('with a length of %s seconds picks %s', (readingTimeSec, template) => {
      expect(
        reason(ranked({ readingTimeSec }), profile(), newUsed()).template,
      ).toBe(template);
    });

    it.each(['watch', 'listen'] as const)(
      'measures a %s item by its duration',
      (format) => {
        const item = ranked({
          format,
          durationSec: 480,
          readingTimeSec: null,
        });
        expect(reason(item, profile(), newUsed()).text).toBe(
          `You said evenings are the hardest. This is a short ${format}.`,
        );
      },
    );
  });

  it('names the followed topic', () => {
    expect(reason(ranked(), profile(), used(1, 0, 0))).toEqual({
      template: 'topic',
      text: 'Because you follow Sleep.',
    });
  });

  describe('format', () => {
    it('gives the length in minutes', () => {
      const item = ranked(
        { format: 'listen', durationSec: 1490, readingTimeSec: null },
        null,
      );
      expect(
        reason(item, profile({ preferredFormats: ['listen'] }), newUsed()),
      ).toEqual({
        template: 'format',
        text: 'A 25-minute listen, like you asked.',
      });
    });

    it.each([
      [1, 'A'],
      [8, 'An'],
      [11, 'An'],
      [18, 'An'],
      [80, 'An'],
      [89, 'An'],
      [100, 'A'],
    ])('puts the right article before %i minutes', (minutes, article) => {
      expect(
        reason(
          ranked({ readingTimeSec: minutes * 60 }),
          profile(),
          used(1, 1, 0),
        ).text,
      ).toBe(`${article} ${minutes}-minute read, like you asked.`);
    });

    it('never says 0 minutes', () => {
      expect(
        reason(ranked({ readingTimeSec: 0 }), profile(), used(1, 1, 0)).text,
      ).toBe('A 1-minute read, like you asked.');
    });

    it.each([
      ['another format', { format: 'watch' as const, durationSec: 60 }],
      ['an unknown length', { readingTimeSec: null }],
    ])('does not apply to %s', (_name, over) => {
      const r = reason(
        ranked(over, null),
        profile({ hardest: null }),
        newUsed(),
      );
      expect(r.template).toBe(null);
    });
  });

  it.each([
    [used(0, 0, 0), 'hardest'],
    [used(1, 0, 0), 'topic'],
    [used(1, 1, 0), 'format'],
    [used(1, 1, 1), 'hardest'],
    [used(2, 1, 1), 'topic'],
  ])('picks the least used template, %j → %s', (usedSoFar, template) => {
    expect(reason(ranked(), profile(), usedSoFar).template).toBe(template);
  });

  it('falls back to the source when no template applies', () => {
    const item = ranked({ readingTimeSec: null }, null);
    expect(reason(item, profile({ hardest: 'not_sure' }), newUsed())).toEqual({
      template: null,
      text: 'Fresh from Calm Weekly.',
    });
  });
});

describe('reasons', () => {
  it('rotates through a feed without counting the fallback', () => {
    const none = ranked({ readingTimeSec: null }, null);
    const items = [ranked(), none, ranked(), ranked(), ranked()];
    expect(reasons(items, profile())).toEqual([
      'You said evenings are the hardest. This is a short read.',
      'Fresh from Calm Weekly.',
      'Because you follow Sleep.',
      'A 5-minute read, like you asked.',
      'You said evenings are the hardest. This is a short read.',
    ]);
  });
});
