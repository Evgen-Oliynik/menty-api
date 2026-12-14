/** What the quiz answers become: the PRD's FR-10 … FR-16. Pure. */
import type {
  contentFormat,
  limitScope,
  phoneTimeEstimate,
  scrollCategory,
  wellbeingGoal as wellbeingGoalEnum,
} from '../db/schema/index.js';
import type { Answers } from './answers.js';

type Answered<K extends keyof Answers> = NonNullable<Answers[K]>;

type ScrollCategory = (typeof scrollCategory.enumValues)[number];
type PhoneTimeEstimate = (typeof phoneTimeEstimate.enumValues)[number];
type ContentFormat = (typeof contentFormat.enumValues)[number];
type LimitScope = (typeof limitScope.enumValues)[number];
type WellbeingGoal = (typeof wellbeingGoalEnum.enumValues)[number];

export const drainCategories = (
  answer: Answered<'q1_drains'>,
): ScrollCategory[] => ('categories' in answer ? answer.categories : []);

export const wellbeingGoal = ({
  goal,
}: Answered<'q4_goal'>): WellbeingGoal | null =>
  goal === 'not_sure' ? null : goal;

/** The bucket of the Q2 hours, and what it takes off the starting Balance. */
export function phoneTime(answer: Answered<'q2_phone_hours'>): {
  bucket: PhoneTimeEstimate;
  estimate: number;
} {
  if (!('hours' in answer)) return { bucket: 'not_sure', estimate: 0 };
  if (answer.hours <= 1) return { bucket: 'under_2h', estimate: 0 };
  if (answer.hours <= 3) return { bucket: 'h2_4', estimate: -5 };
  if (answer.hours <= 5) return { bucket: 'h4_6', estimate: -10 };
  return { bucket: 'h6_plus', estimate: -15 };
}

export const balanceStart = (answer: Answered<'q2_phone_hours'>): number =>
  70 + phoneTime(answer).estimate;

const DELIVERY_TIMES: Record<Answered<'q5_hardest'>['time'], string> = {
  morning: '08:00',
  daytime: '13:00',
  evening: '18:00',
  late_night: '23:00',
  not_sure: '18:00',
};

export const deliveryTime = (answer: Answered<'q5_hardest'>): string =>
  DELIVERY_TIMES[answer.time];

export const feedSeconds = (answer: Answered<'q6_minutes'>): number =>
  answer.minutes * 60;

/** A ranking preference. `do` and `not_sure` prefer no format. */
export const preferredFormats = ({
  format,
}: Answered<'q6_format'>): ContentFormat[] =>
  format === 'do' || format === 'not_sure' ? [] : [format];

/** Created on completion where the user has none yet. */
export const DEFAULT_LIMITS: {
  scope: Exclude<LimitScope, 'feed'>;
  dailySeconds: number;
}[] = [
  { scope: 'read', dailySeconds: 20 * 60 },
  { scope: 'watch', dailySeconds: 20 * 60 },
  { scope: 'listen', dailySeconds: 30 * 60 },
];

export interface PickedTopic {
  id: string;
  name: string;
  parentId: string | null;
}

/** The Q3 picks among `rows`: parents first, each group in pick order. */
export function pickedTopics(
  answer: Answered<'q3_topics'>,
  rows: PickedTopic[],
): PickedTopic[] {
  if (!('topicIds' in answer)) return [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const picked = answer.topicIds.flatMap((id) => byId.get(id) ?? []);
  return [
    ...picked.filter((topic) => topic.parentId === null),
    ...picked.filter((topic) => topic.parentId !== null),
  ];
}
