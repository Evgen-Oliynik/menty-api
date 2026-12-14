import { answerSchemas } from './answers.js';
import {
  balanceStart,
  DEFAULT_LIMITS,
  deliveryTime,
  drainCategories,
  feedSeconds,
  phoneTime,
  pickedTopics,
  preferredFormats,
  wellbeingGoal,
} from './mapping.js';

describe('Q1 drains', () => {
  it.each(['news', 'social', 'work_chats', 'games'] as const)(
    'keeps %s',
    (category) => {
      expect(drainCategories({ categories: [category] })).toEqual([category]);
    },
  );

  it('keeps the pick order', () => {
    expect(drainCategories({ categories: ['games', 'news'] })).toEqual([
      'games',
      'news',
    ]);
  });

  it('is empty when not sure', () => {
    expect(drainCategories({ notSure: true })).toEqual([]);
  });
});

describe('Q2 phone hours', () => {
  it.each([
    [0, 'under_2h', 0, 70],
    [1, 'under_2h', 0, 70],
    [2, 'h2_4', -5, 65],
    [3, 'h2_4', -5, 65],
    [4, 'h4_6', -10, 60],
    [5, 'h4_6', -10, 60],
    [6, 'h6_plus', -15, 55],
    [7, 'h6_plus', -15, 55],
    [8, 'h6_plus', -15, 55],
    [9, 'h6_plus', -15, 55],
    [10, 'h6_plus', -15, 55],
    [11, 'h6_plus', -15, 55],
    [12, 'h6_plus', -15, 55],
  ])('%i hours is %s', (hours, bucket, estimate, start) => {
    expect(phoneTime({ hours })).toEqual({ bucket, estimate });
    expect(balanceStart({ hours })).toBe(start);
  });

  it('is not_sure and costs nothing when skipped', () => {
    expect(phoneTime({ skipped: true })).toEqual({
      bucket: 'not_sure',
      estimate: 0,
    });
    expect(balanceStart({ skipped: true })).toBe(70);
  });
});

describe('Q3 topics', () => {
  const rows = [
    { id: 'jazz', name: 'Jazz', parentId: 'music' },
    { id: 'music', name: 'Music', parentId: null },
    { id: 'yoga', name: 'Yoga', parentId: 'sport' },
    { id: 'nature', name: 'Nature', parentId: null },
  ];
  const names = (topicIds: string[]) =>
    pickedTopics({ topicIds }, rows).map((topic) => topic.name);

  it('puts parents before subtopics, each in pick order', () => {
    expect(names(['yoga', 'nature', 'jazz', 'music'])).toEqual([
      'Nature',
      'Music',
      'Yoga',
      'Jazz',
    ]);
  });

  it('drops a pick that has no row', () => {
    expect(names(['gone', 'jazz'])).toEqual(['Jazz']);
  });

  it('is empty when not sure', () => {
    expect(pickedTopics({ notSure: true }, rows)).toEqual([]);
  });
});

describe('Q4 goal', () => {
  it.each(['sleep', 'anxiety', 'focus'] as const)('keeps %s', (goal) => {
    expect(wellbeingGoal({ goal })).toBe(goal);
  });

  it('is null when not sure', () => {
    expect(wellbeingGoal({ goal: 'not_sure' })).toBeNull();
  });
});

describe('Q5 hardest time', () => {
  const times = {
    morning: '08:00',
    daytime: '13:00',
    evening: '18:00',
    late_night: '23:00',
    not_sure: '18:00',
  };

  it.each(answerSchemas.q5_hardest.shape.time.options)('%s', (time) => {
    expect(deliveryTime({ time })).toBe(times[time]);
  });
});

describe('Q6', () => {
  it.each([
    [5, 300],
    [15, 900],
    [30, 1800],
  ] as const)('%i minutes is %i seconds', (minutes, seconds) => {
    expect(feedSeconds({ minutes })).toBe(seconds);
  });

  const formats = {
    read: ['read'],
    listen: ['listen'],
    watch: ['watch'],
    do: [],
    not_sure: [],
  };

  it.each(answerSchemas.q6_format.shape.format.options)(
    'format %s',
    (format) => {
      expect(preferredFormats({ format })).toEqual(formats[format]);
    },
  );

  it('defaults the other limits to 20, 20 and 30 minutes', () => {
    expect(DEFAULT_LIMITS).toEqual([
      { scope: 'read', dailySeconds: 1200 },
      { scope: 'watch', dailySeconds: 1200 },
      { scope: 'listen', dailySeconds: 1800 },
    ]);
  });
});
