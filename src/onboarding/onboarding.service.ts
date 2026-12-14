import {
  ConflictException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { invalidInput } from '../common/errors/unprocessable.js';
import { DB, type Db } from '../db/db.module.js';
import {
  onboardingAnswers,
  topics,
  usageLimits,
  users,
  userSettings,
  userTopics,
} from '../db/schema/index.js';
import { FeedRebuildService } from '../feed/feed-rebuild.service.js';
import { BACKFILL_TOPIC_JOB } from '../jobs/job-names.js';
import { JobQueue, type JobTx } from '../jobs/job-queue.js';
import { ANSWER_KEYS, nextKey, type Answers } from './answers.js';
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
import type { OnboardingResponse, PlanResponse } from './onboarding.dto.js';
import { parseAnswer } from './parse-answer.js';

type Reader = Pick<Db, 'select'>;

@Injectable()
export class OnboardingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jobs: JobQueue,
    private readonly rebuilds: FeedRebuildService,
  ) {}

  async get(userId: string): Promise<OnboardingResponse> {
    const [answers, [user]] = await Promise.all([
      this.answers(this.db, userId),
      this.db
        .select({ completedAt: users.onboardingCompletedAt })
        .from(users)
        .where(eq(users.id, userId)),
    ]);

    return {
      answers,
      nextKey: nextKey(answers),
      completed: user.completedAt !== null,
    };
  }

  async saveAnswer(userId: string, key: string, body: unknown): Promise<void> {
    const parsed = parseAnswer(key, body);
    if ('topicIds' in parsed.answer) {
      await this.assertActiveTopics(parsed.answer.topicIds);
    }

    await this.db
      .insert(onboardingAnswers)
      .values({ userId, questionKey: parsed.key, answer: parsed.answer })
      .onConflictDoUpdate({
        target: [onboardingAnswers.userId, onboardingAnswers.questionKey],
        set: { answer: parsed.answer, answeredAt: sql`now()` },
      });
  }

  /** Applies the answers to the user's settings. Safe to call again. */
  complete(userId: string): Promise<PlanResponse> {
    return this.db.transaction(async (tx) => {
      // Locks the user, so two calls apply one after the other.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');

      const answers = completeAnswers(await this.answers(tx, userId));

      const [previous] = await tx
        .select({
          drains: userSettings.drainCategories,
          goal: userSettings.wellbeingGoal,
        })
        .from(userSettings)
        .where(eq(userSettings.userId, userId));
      const drains = drainCategories(answers.q1_drains);
      const goal = wellbeingGoal(answers.q4_goal);
      await tx
        .update(userSettings)
        .set({
          drainCategories: drains,
          wellbeingGoal: goal,
          phoneTimeEstimate: phoneTime(answers.q2_phone_hours).bucket,
          feedDeliveryTime: deliveryTime(answers.q5_hardest),
          preferredFormats: preferredFormats(answers.q6_format),
        })
        .where(eq(userSettings.userId, userId));

      const dailySeconds = feedSeconds(answers.q6_minutes);
      await tx
        .insert(usageLimits)
        .values({ userId, scope: 'feed', dailySeconds })
        .onConflictDoUpdate({
          target: [usageLimits.userId, usageLimits.scope],
          set: { dailySeconds },
        });
      await tx
        .insert(usageLimits)
        .values(DEFAULT_LIMITS.map((limit) => ({ userId, ...limit })))
        .onConflictDoNothing();

      const before = await this.followedIds(tx, userId);
      await tx
        .delete(userTopics)
        .where(
          and(
            eq(userTopics.userId, userId),
            eq(userTopics.origin, 'onboarding'),
          ),
        );
      const picked = await this.pickedTopics(tx, answers.q3_topics);
      if (picked.length > 0) {
        await tx
          .insert(userTopics)
          .values(
            picked.map(({ id }) => ({
              userId,
              topicId: id,
              origin: 'onboarding' as const,
            })),
          )
          // A topic the user already has, such as a `manual` one, stays so.
          .onConflictDoNothing();
      }
      const after = await this.followedIds(tx, userId);
      const added = after.filter((id) => !before.includes(id));
      const removed = before.filter((id) => !after.includes(id));
      await this.adjustFollowers(tx, added, 1);
      await this.adjustFollowers(tx, removed, -1);
      await this.startBackfills(tx, added);
      const changed =
        added.length > 0 ||
        removed.length > 0 ||
        !sameValues(previous.drains ?? [], drains) ||
        previous.goal !== goal;
      const feedWillUpdate =
        changed && (await this.rebuilds.choicesChanged(tx, userId));

      await tx
        .update(users)
        .set({ onboardingCompletedAt: sql`now()` })
        .where(and(eq(users.id, userId), isNull(users.onboardingCompletedAt)));

      return {
        ...(await this.buildPlan(tx, userId, answers)),
        feedWillUpdate,
      };
    });
  }

  private async followedIds(db: Reader, userId: string): Promise<string[]> {
    const rows = await db
      .select({ id: userTopics.topicId })
      .from(userTopics)
      .where(eq(userTopics.userId, userId));
    return rows.map((row) => row.id);
  }

  /** Moves `followers_count` by one step, so concurrent users never overwrite each other. */
  private async adjustFollowers(
    tx: JobTx,
    ids: string[],
    delta: 1 | -1,
  ): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(topics)
      .set({
        followersCount:
          delta === 1
            ? sql`${topics.followersCount} + 1`
            : sql`greatest(${topics.followersCount} - 1, 0)`,
      })
      .where(inArray(topics.id, ids));
  }

  /** A newly followed topic nobody gathered content for starts its backfill. */
  private async startBackfills(tx: JobTx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const started = await tx
      .update(topics)
      .set({ ingestStatus: 'backfilling' })
      .where(and(inArray(topics.id, ids), eq(topics.ingestStatus, 'new')))
      .returning({ id: topics.id });
    for (const { id } of started) {
      await this.jobs.send(
        BACKFILL_TOPIC_JOB,
        { topicId: id },
        { singletonKey: id, tx },
      );
    }
  }

  async plan(userId: string): Promise<PlanResponse> {
    const [user] = await this.db
      .select({ completedAt: users.onboardingCompletedAt })
      .from(users)
      .where(eq(users.id, userId));
    if (user.completedAt === null) {
      throw new ConflictException({
        code: 'onboarding_incomplete',
        message: 'Onboarding is not complete',
      });
    }
    // Completion needed every answer, and none is ever removed.
    const answers = completeAnswers(await this.answers(this.db, userId));
    return {
      ...(await this.buildPlan(this.db, userId, answers)),
      feedWillUpdate: false,
    };
  }

  /**
   * The feed's length and time are read from the settings, which the user can
   * change without the quiz; the rest is what was answered.
   */
  private async buildPlan(
    db: Reader,
    userId: string,
    answers: Required<Answers>,
  ): Promise<Omit<PlanResponse, 'feedWillUpdate'>> {
    const [settings] = await db
      .select({ deliveryTime: userSettings.feedDeliveryTime })
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    const [feed] = await db
      .select({ dailySeconds: usageLimits.dailySeconds })
      .from(usageLimits)
      .where(
        and(eq(usageLimits.userId, userId), eq(usageLimits.scope, 'feed')),
      );
    const picked = await this.pickedTopics(db, answers.q3_topics);

    return {
      hardest: answers.q5_hardest.time,
      goal: answers.q4_goal.goal,
      feedMinutes: feed.dailySeconds / 60,
      // A `time` column reads back as `HH:MM:SS`.
      deliveryTime: settings.deliveryTime.slice(0, 5),
      topTopics: picked.slice(0, 2).map((topic) => topic.name),
      drains: drainCategories(answers.q1_drains),
      balanceStart: balanceStart(answers.q2_phone_hours),
    };
  }

  /** A topic deactivated since it was picked is left out. */
  private async pickedTopics(
    db: Reader,
    answer: Required<Answers>['q3_topics'],
  ) {
    if (!('topicIds' in answer)) return [];
    const rows = await db
      .select({ id: topics.id, name: topics.name, parentId: topics.parentId })
      .from(topics)
      .where(
        and(inArray(topics.id, answer.topicIds), eq(topics.isActive, true)),
      );
    return pickedTopics(answer, rows);
  }

  private async answers(db: Reader, userId: string): Promise<Answers> {
    const rows = await db
      .select()
      .from(onboardingAnswers)
      .where(eq(onboardingAnswers.userId, userId));
    // Only `saveAnswer` writes these rows, after validating them.
    const answers = Object.fromEntries(
      rows.map((row) => [row.questionKey, row.answer]),
    ) as Answers;
    return answers;
  }

  private async assertActiveTopics(ids: string[]): Promise<void> {
    const active = await this.db
      .select({ id: topics.id })
      .from(topics)
      .where(and(inArray(topics.id, ids), eq(topics.isActive, true)));
    if (active.length !== ids.length) {
      throw invalidInput({
        'answer.topicIds': ['every id must be an active topic'],
      });
    }
  }
}

/** Both without repeats, so order is all that may differ between equal ones. */
const sameValues = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

const missingKeys = (answers: Answers) =>
  ANSWER_KEYS.filter((key) => answers[key] === undefined);

const isComplete = (answers: Answers): answers is Required<Answers> =>
  missingKeys(answers).length === 0;

/** The answers, or `422 onboarding_incomplete` naming the missing keys. */
function completeAnswers(answers: Answers): Required<Answers> {
  if (isComplete(answers)) return answers;
  throw new UnprocessableEntityException({
    code: 'onboarding_incomplete',
    message: 'Some quiz questions have no answer',
    details: { missing: missingKeys(answers) },
  });
}
