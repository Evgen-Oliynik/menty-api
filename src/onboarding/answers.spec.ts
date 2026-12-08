import { ANSWER_KEYS, nextKey, type Answers } from './answers.js';
import { parseAnswer } from './parse-answer.js';

const topicId = '0197a1b2-0000-7000-8000-000000000001';

describe('parseAnswer', () => {
  it.each([
    ['q1_drains', { categories: ['news', 'social', 'work_chats', 'games'] }],
    ['q1_drains', { notSure: true }],
    ['q2_phone_hours', { hours: 0 }],
    ['q2_phone_hours', { hours: 12 }],
    ['q2_phone_hours', { skipped: true }],
    ['q3_topics', { topicIds: [topicId] }],
    ['q3_topics', { notSure: true }],
    ['q4_goal', { goal: 'not_sure' }],
    ['q5_hardest', { time: 'late_night' }],
    ['q6_minutes', { minutes: 5 }],
    ['q6_format', { format: 'do' }],
  ])('%s takes %o', (key, answer) => {
    expect(parseAnswer(key, { answer })).toEqual({ key, answer });
  });

  it('drops repeated picks and lower-cases topic ids', () => {
    expect(
      parseAnswer('q1_drains', {
        answer: { categories: ['games', 'news', 'games'] },
      }).answer,
    ).toEqual({ categories: ['games', 'news'] });
    expect(
      parseAnswer('q3_topics', {
        answer: { topicIds: [topicId.toUpperCase(), topicId] },
      }).answer,
    ).toEqual({ topicIds: [topicId] });
  });

  it.each([
    ['q7_other', { answer: { notSure: true } }],
    ['constructor', { answer: { notSure: true } }],
    ['q1_drains', undefined],
    ['q1_drains', {}],
    ['q1_drains', { notSure: true }],
    ['q1_drains', { answer: { notSure: true }, extra: 1 }],
    ['q1_drains', { answer: { categories: [] } }],
    ['q1_drains', { answer: { categories: ['tv'] } }],
    ['q1_drains', { answer: { notSure: false } }],
    ['q1_drains', { answer: { categories: ['news'], notSure: true } }],
    ['q2_phone_hours', { answer: { hours: -1 } }],
    ['q2_phone_hours', { answer: { hours: 13 } }],
    ['q2_phone_hours', { answer: { hours: 1.5 } }],
    ['q2_phone_hours', { answer: { hours: '3' } }],
    ['q3_topics', { answer: { topicIds: [] } }],
    ['q3_topics', { answer: { topicIds: ['music'] } }],
    ['q4_goal', { answer: { goal: 'money' } }],
    ['q5_hardest', { answer: { time: 'noon' } }],
    ['q6_minutes', { answer: { minutes: 10 } }],
    ['q6_minutes', { answer: { minutes: '5' } }],
    ['q6_format', { answer: { format: 'sing' } }],
    ['q6_format', { answer: null }],
  ])('%s rejects %o with 422', (key, body) => {
    expect(() => parseAnswer(key, body)).toThrow(
      expect.objectContaining({
        status: 422,
        response: expect.objectContaining({
          code: 'validation_failed',
        }) as unknown,
      }) as Error,
    );
  });
});

describe('nextKey', () => {
  const all: Answers = {
    q1_drains: { notSure: true },
    q2_phone_hours: { skipped: true },
    q3_topics: { notSure: true },
    q4_goal: { goal: 'sleep' },
    q5_hardest: { time: 'evening' },
    q6_minutes: { minutes: 15 },
    q6_format: { format: 'read' },
  };
  const without = (...keys: (keyof Answers)[]): Answers =>
    Object.fromEntries(
      Object.entries(all).filter(([key]) => !(keys as string[]).includes(key)),
    );

  it('walks the screens in order', () => {
    const expected = [
      'q1_drains',
      'q2_phone_hours',
      'q3_topics',
      'q4_goal',
      'q5_hardest',
      'q6',
      'q6',
      null,
    ];
    expect(
      expected.map((_, answered) =>
        nextKey(without(...ANSWER_KEYS.slice(answered))),
      ),
    ).toEqual(expected);
  });

  it('is the first gap, whatever follows it', () => {
    expect(nextKey(without('q3_topics', 'q5_hardest'))).toBe('q3_topics');
    expect(nextKey(without('q6_minutes'))).toBe('q6');
  });
});
