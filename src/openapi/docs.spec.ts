import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { HealthModule } from '../health/health.module.js';
import { setupDocs } from './docs.js';

describe('Swagger UI', () => {
  let app: INestApplication<Server>;

  const start = async (nodeEnv: string) => {
    const moduleRef = await Test.createTestingModule({
      imports: [HealthModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    setupDocs(app, nodeEnv);
    await app.init();
    return request(app.getHttpServer());
  };

  afterEach(() => app.close());

  it('is served at /docs in development', async () => {
    const http = await start('development');
    await http.get('/docs').expect(200).expect('Content-Type', /html/);
  });

  it.each(['test', 'production'])('is not served in %s', async (nodeEnv) => {
    const http = await start(nodeEnv);
    await http.get('/docs').expect(404);
    await http.get('/docs-json').expect(404);
  });
});
