import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module.js';
import { emailOtps } from '../../db/schema/index.js';
import { codeEmail } from './code-email.template.js';
import {
  createEmailCode,
  EMAIL_CODE_TTL_MINUTES,
  hashEmailCode,
} from './email-code.js';
import { EMAIL_SENDER, type EmailSender } from './email-sender.js';

const RESEND_AFTER_MS = 60_000;
const CODES_PER_HOUR = 5;
const MAX_TRIES = 5;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * The sign-in codes sent by email. Only the newest code of an address counts.
 * Addresses come in normalised: trimmed and lowercased.
 */
@Injectable()
export class EmailCodeService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  /** Sends a new code, unless the address has had too many or one just now. */
  async send(email: string): Promise<void> {
    if (!this.sender.configured) {
      throw new ServiceUnavailableException({
        code: 'provider_not_configured',
        message: 'Email sign-in is not configured',
      });
    }
    const code = createEmailCode();

    const id = await this.db.transaction(async (tx) => {
      await lockEmail(tx, email);
      const now = Date.now();
      const lastHour = await tx
        .select({ createdAt: emailOtps.createdAt })
        .from(emailOtps)
        .where(
          and(
            eq(emailOtps.email, email),
            gt(emailOtps.createdAt, new Date(now - 3_600_000)),
          ),
        )
        .orderBy(desc(emailOtps.createdAt));
      if (lastHour.length >= CODES_PER_HOUR) {
        throw tooManyRequests(
          'too_many_codes',
          'Too many codes for this email',
        );
      }
      const wait = lastHour[0]
        ? lastHour[0].createdAt.getTime() + RESEND_AFTER_MS - now
        : 0;
      if (wait > 0) {
        throw tooManyRequests(
          'resend_too_soon',
          'A code was sent a moment ago',
          {
            retryAfterSec: Math.ceil(wait / 1000),
          },
        );
      }

      const [row] = await tx
        .insert(emailOtps)
        .values({
          email,
          codeHash: hashEmailCode(code),
          createdAt: new Date(now),
          expiresAt: new Date(now + EMAIL_CODE_TTL_MINUTES * 60_000),
        })
        .returning({ id: emailOtps.id });
      return row.id;
    });

    // Sent outside the transaction, which would hold its connection meanwhile.
    try {
      await this.sender.send(codeEmail(email, code));
    } catch (error) {
      // No code went out: it must not count against the limits.
      await this.db.delete(emailOtps).where(eq(emailOtps.id, id));
      throw error;
    }
  }

  /** Uses up the address's code, or counts a wrong try and throws. */
  async consume(email: string, code: string): Promise<void> {
    // Returns rather than throws, so that a counted try is committed.
    const triesLeft = await this.db.transaction(async (tx) => {
      // One guess at a time, so parallel ones cannot exceed the tries.
      await lockEmail(tx, email);
      const [latest] = await tx
        .select()
        .from(emailOtps)
        .where(eq(emailOtps.email, email))
        .orderBy(desc(emailOtps.createdAt))
        .limit(1);
      if (
        !latest ||
        latest.consumedAt ||
        latest.expiresAt.getTime() <= Date.now() ||
        latest.attempts >= MAX_TRIES
      ) {
        return 'expired';
      }

      const right = latest.codeHash === hashEmailCode(code);
      await tx
        .update(emailOtps)
        .set(
          right
            ? { consumedAt: new Date() }
            : { attempts: latest.attempts + 1 },
        )
        .where(eq(emailOtps.id, latest.id));
      return right ? 'ok' : MAX_TRIES - latest.attempts - 1;
    });

    if (triesLeft === 'ok') return;
    if (triesLeft === 'expired') {
      throw new UnauthorizedException({
        code: 'code_expired',
        message: 'This code has expired',
      });
    }
    throw new UnauthorizedException({
      code: 'invalid_code',
      message: 'Wrong code',
      details: { triesLeft },
    });
  }
}

/** Serialises the requests about one address until the transaction ends. */
const lockEmail = async (tx: Tx, email: string): Promise<void> => {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`email:${email}`}, 0))`,
  );
};

const tooManyRequests = (code: string, message: string, details?: object) =>
  new HttpException({ code, message, details }, HttpStatus.TOO_MANY_REQUESTS);
