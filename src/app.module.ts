import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ErrorsModule } from './common/errors/errors.module.js';
import { validateEnv } from './config/env.js';
import { DbModule } from './db/db.module.js';
import { HealthModule } from './health/health.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ErrorsModule,
    DbModule,
    HealthModule,
  ],
})
export class AppModule {}
