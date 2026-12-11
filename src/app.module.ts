import { Module, type OnModuleInit } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { ErrorsModule } from './common/errors/errors.module.js';
import { type Env, validateEnv } from './config/env.js';
import { DbModule } from './db/db.module.js';
import { EmbeddingModule } from './embedding/embedding.module.js';
import { FeedModule } from './feed/feed.module.js';
import { IngestModule } from './ingest/ingest.module.js';
import { ContentModule } from './content/content.module.js';
import { HealthModule } from './health/health.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { LibraryModule } from './library/library.module.js';
import { MeModule } from './me/me.module.js';
import { OnboardingModule } from './onboarding/onboarding.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { SourcesModule } from './sources/sources.module.js';
import { TopicsModule } from './topics/topics.module.js';
import { UsageModule } from './usage/usage.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ErrorsModule,
    DbModule,
    // Before JobsModule, so it shuts down after the queue has drained its jobs.
    EmbeddingModule,
    JobsModule,
    AuthModule,
    HealthModule,
    MeModule,
    OnboardingModule,
    FeedModule,
    SettingsModule,
    TopicsModule,
    IngestModule,
    ContentModule,
    SourcesModule,
    UsageModule,
    LibraryModule,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // Here rather than in `main.ts`, so the app the tests build has it too.
  onModuleInit(): void {
    // A hop count, never `true`: that would believe any `X-Forwarded-For`.
    this.adapterHost.httpAdapter
      .getInstance<{ set(name: string, value: number): void }>()
      .set('trust proxy', this.config.get('TRUST_PROXY_HOPS', { infer: true }));
  }
}
