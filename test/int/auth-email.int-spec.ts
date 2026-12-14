import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { eq, like } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { AccountsService } from '../../src/auth/accounts.service.js';
import type { AuthResponse, SignInResponse } from '../../src/auth/auth.dto.js';
import { hashEmailCode } from '../../src/auth/email/email-code.js';
import {
  EMAIL_SENDER,
  type Email,
  type EmailSender,
} from '../../src/auth/email/email-sender.js';
import { DB, type Db } from '../../src/db/db.module.js';
import { authIdentities, emailOtps, users } from '../../src/db/schema/index.js';

const MINUTE = 60_000;

describe('sign in with an email code', () => {
  let app: INestApplication<Server>;
  let db: Db;
  let email: string;
  const userIds: string[] = [];
  const send = vi.fn<EmailSender['send']>();
  let configured = true;

  // A new app per test. The rate limit of `/auth/*` is off: these tests make
  // more requests than it allows.
  beforeEach(async () => {
    // Only `Date`: the database driver needs the real timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    email = `${Math.random().toString(36).slice(2, 10)}@example.com`;
    configured = true;
    send.mockReset().mockResolvedValue();
    const sender: EmailSender = {
      get configured() {
        return configured;
      },
      send,
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EMAIL_SENDER)
      .useValue(sender)
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get<Db>(DB);
  });

  // The int specs share one database, so leave nothing behind.
  afterEach(async () => {
    const accounts = app.get(AccountsService, { strict: false });
    for (const id of userIds) {
      await db.transaction((tx) => accounts.deleteUser(tx, id));
    }
    userIds.length = 0;
    await db.delete(emailOtps).where(like(emailOtps.email, '%@example.com'));
    await app.close();
    vi.useRealTimers();
  });

  const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

  const anonymous = async (): Promise<AuthResponse> => {
    const response = await request(app.getHttpServer())
      .post('/auth/anonymous')
      .send({
        platform: 'ios',
        appVersion: '1.0.0',
        osVersion: '19.2',
        timezone: 'Europe/Kyiv',
        locale: 'en-US',
      })
      .expect(201);
    const body = response.body as AuthResponse;
    userIds.push(body.user.id);
    return body;
  };

  const start = (from: AuthResponse, to: string = email) =>
    request(app.getHttpServer())
      .post('/auth/email/start')
      .set('Authorization', `Bearer ${from.accessToken}`)
      .send({ email: to });

  const verify = (from: AuthResponse, code: string, of: string = email) =>
    request(app.getHttpServer())
      .post('/auth/email/verify')
      .set('Authorization', `Bearer ${from.accessToken}`)
      .send({ email: of, code });

  const lastEmail = (): Email => send.mock.lastCall![0];
  const lastCode = () => lastEmail().subject.slice(-6);
  const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

  /** Sends a code to the address and answers with it. */
  const codeFor = async (from: AuthResponse, to: string = email) => {
    await start(from, to).expect(204);
    return lastCode();
  };

  const codes = () =>
    db.select().from(emailOtps).where(eq(emailOtps.email, email));

  it('sends a code, keeps its hash and links the address', async () => {
    const phone = await anonymous();

    const code = await codeFor(phone);

    expect(lastEmail().to).toBe(email);
    expect(await codes()).toMatchObject([
      { codeHash: hashEmailCode(code), attempts: 0, consumedAt: null },
    ]);

    const response = await verify(phone, code).expect(200);
    const signedIn = response.body as SignInResponse;
    expect(signedIn.switched).toBe(false);
    expect(signedIn.user).toEqual({
      id: phone.user.id,
      isAnonymous: false,
      onboardingCompleted: false,
      displayName: null,
      email,
    });
    expect(
      await db
        .select()
        .from(authIdentities)
        .where(eq(authIdentities.userId, phone.user.id)),
    ).toMatchObject([
      { provider: 'email', providerUserId: email, emailVerified: true },
    ]);
    expect((await codes())[0].consumedAt).not.toBeNull();
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: signedIn.refreshToken })
      .expect(200);
  });

  it('takes a code once', async () => {
    const phone = await anonymous();
    const code = await codeFor(phone);
    await verify(phone, code).expect(200);

    const response = await verify(phone, code).expect(401);

    expect(response.body).toMatchObject({ code: 'code_expired' });
  });

  it('waits 60 s before sending again', async () => {
    const phone = await anonymous();
    await start(phone).expect(204);
    pass(20_000);

    const response = await start(phone).expect(429);

    expect(response.body).toMatchObject({ code: 'resend_too_soon' });
    const { retryAfterSec } = (
      response.body as { details: { retryAfterSec: number } }
    ).details;
    expect(retryAfterSec).toBeGreaterThan(35);
    expect(retryAfterSec).toBeLessThanOrEqual(40);
    expect(send).toHaveBeenCalledTimes(1);

    pass(retryAfterSec * 1000);
    await start(phone).expect(204);
  });

  it('sends at most 5 codes to an address in an hour', async () => {
    const phone = await anonymous();
    for (let i = 0; i < 5; i++) {
      await start(phone).expect(204);
      pass(MINUTE + 1000);
    }

    const response = await start(phone).expect(429);

    expect(response.body).toMatchObject({ code: 'too_many_codes' });
    expect(send).toHaveBeenCalledTimes(5);
    await start(phone, `other-${email}`).expect(204);
    pass(60 * MINUTE);
    // The first access token has expired by now.
    await start(await anonymous()).expect(204);
  });

  it('counts wrong tries and burns the code on the fifth', async () => {
    const phone = await anonymous();
    const code = await codeFor(phone);

    for (const triesLeft of [4, 3, 2, 1, 0]) {
      const response = await verify(phone, wrong(code)).expect(401);
      expect(response.body).toMatchObject({
        code: 'invalid_code',
        details: { triesLeft },
      });
    }

    const response = await verify(phone, code).expect(401);
    expect(response.body).toMatchObject({ code: 'code_expired' });
    expect(await codes()).toMatchObject([{ attempts: 5, consumedAt: null }]);
  });

  it('refuses a code after 10 minutes', async () => {
    const phone = await anonymous();
    const code = await codeFor(phone);
    pass(10 * MINUTE + 1000);

    const response = await verify(phone, code).expect(401);

    expect(response.body).toMatchObject({ code: 'code_expired' });
  });

  it('takes only the newest code of an address', async () => {
    const phone = await anonymous();
    const older = await codeFor(phone);
    pass(MINUTE + 1000);
    let newer = await codeFor(phone);
    // One chance in a million that both codes are the same.
    while (newer === older) {
      pass(MINUTE + 1000);
      newer = await codeFor(phone);
    }

    const response = await verify(phone, older).expect(401);

    expect(response.body).toMatchObject({ code: 'invalid_code' });
    await verify(phone, newer).expect(200);
  });

  it('switches to the account of the address, whatever its case', async () => {
    const first = await anonymous();
    await verify(first, await codeFor(first)).expect(200);
    pass(MINUTE + 1000);
    const phone = await anonymous();
    const shouted = ` ${email.toUpperCase()} `;

    const code = await codeFor(phone, shouted);
    expect(lastEmail().to).toBe(email);
    const response = await verify(phone, code, shouted).expect(200);

    expect(response.body).toMatchObject({
      switched: true,
      user: { id: first.user.id, email },
    });
    expect(
      await db.select().from(users).where(eq(users.id, phone.user.id)),
    ).toEqual([]);
  });

  it('leaves no code behind when the account is deleted', async () => {
    const phone = await anonymous();
    await verify(phone, await codeFor(phone)).expect(200);

    const accounts = app.get(AccountsService, { strict: false });
    await db.transaction((tx) => accounts.deleteUser(tx, phone.user.id));

    expect(await codes()).toEqual([]);
  });

  it('does not count a code that could not be sent', async () => {
    const phone = await anonymous();
    send.mockRejectedValueOnce(new Error('SMTP is down'));

    await start(phone).expect(500);

    expect(await codes()).toEqual([]);
    await start(phone).expect(204);
  });

  it('answers 503 without a mail server', async () => {
    configured = false;

    const response = await start(await anonymous()).expect(503);

    expect(response.body).toMatchObject({ code: 'provider_not_configured' });
  });

  it('refuses what is not an email address or a code', async () => {
    const phone = await anonymous();

    await start(phone, 'ada').expect(400);
    await verify(phone, '12345').expect(400);
    expect(send).not.toHaveBeenCalled();
  });

  it('needs an access token', async () => {
    await request(app.getHttpServer())
      .post('/auth/email/start')
      .send({ email })
      .expect(401);
    await request(app.getHttpServer())
      .post('/auth/email/verify')
      .send({ email, code: '123456' })
      .expect(401);
  });
});
