import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { setupDocs } from './openapi/docs.js';

const app = await NestFactory.create(AppModule);
// Lets modules close their connections on SIGINT and SIGTERM.
app.enableShutdownHooks();
const config = app.get<ConfigService<Env, true>>(ConfigService);
setupDocs(app, config.get('NODE_ENV', { infer: true }));
await app.listen(config.get('PORT', { infer: true }));
