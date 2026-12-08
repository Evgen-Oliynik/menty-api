import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module.js';
import { onboardingAnswers, topics, users } from '../db/schema/index.js';
import { nextKey, type Answers } from './answers.js';
import { invalidAnswer } from './invalid-answer.js';
import type { OnboardingResponse } from './onboarding.dto.js';
import { parseAnswer } from './parse-answer.js';

@Injectable()
export class OnboardingService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async get(userId: string): Promise<OnboardingResponse> {
    const [rows, [user]] = await Promise.all([
      this.db
        .select()
        .from(onboardingAnswers)
        .where(eq(onboardingAnswers.userId, userId)),
      this.db
        .select({ completedAt: users.onboardingCompletedAt })
        .from(users)
        .where(eq(users.id, userId)),
    ]);
    // Only `saveAnswer` writes these rows, after validating them.
    const answers = Object.fromEntries(
      rows.map((row) => [row.questionKey, row.answer]),
    ) as Answers;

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

  private async assertActiveTopics(ids: string[]): Promise<void> {
    const active = await this.db
      .select({ id: topics.id })
      .from(topics)
      .where(and(inArray(topics.id, ids), eq(topics.isActive, true)));
    if (active.length !== ids.length) {
      throw invalidAnswer({
        'answer.topicIds': ['every id must be an active topic'],
      });
    }
  }
}
