import type { INestApplication } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { createDocument } from './document.js';

/** Swagger UI at `/docs`, in development only. */
export function setupDocs(app: INestApplication, nodeEnv: string): void {
  if (nodeEnv !== 'development') return;
  SwaggerModule.setup('docs', app, () => createDocument(app));
}
