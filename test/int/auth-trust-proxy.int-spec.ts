import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

describe('trust proxy and the /auth limit', () => {
  let app: INestApplication<Server>;

  const start = async (hops: string) => {
    vi.stubEnv('TRUST_PROXY_HOPS', hops);
    // The environment is read when AppModule is imported, so import it anew.
    vi.resetModules();
    const { AppModule } = await import('../../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  };

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  // An empty body: a rejected request counts too, and writes nothing.
  const post = (forwardedFor: string) =>
    request(app.getHttpServer())
      .post('/auth/anonymous')
      .set('X-Forwarded-For', forwardedFor)
      .send({});

  const spendBudget = async (forwardedFor: string) => {
    for (let i = 0; i < 10; i++) await post(forwardedFor).expect(400);
  };

  it('gives each forwarded address its own budget behind one proxy', async () => {
    await start('1');
    await spendBudget('203.0.113.1');

    await post('203.0.113.1').expect(429);
    await post('203.0.113.2').expect(400);
    // The proxy appends the address it saw; what the client sent before it
    // does not count.
    await post('203.0.113.9, 203.0.113.1').expect(429);
  });

  it('ignores a spoofed address with no proxy', async () => {
    await start('0');
    await spendBudget('203.0.113.1');

    await post('203.0.113.2').expect(429);
  });
});
