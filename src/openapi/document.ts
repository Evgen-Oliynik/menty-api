import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { ErrorResponse } from '../common/errors/error-response.dto.js';

/** The one description of the API: `openapi.json` and `/docs` both use it. */
export function createDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Menty API')
    .setVersion('1.0')
    .addGlobalResponse({
      status: 'default',
      description: 'Any error',
      type: ErrorResponse,
    })
    .build();
  return SwaggerModule.createDocument(app, config, {
    extraModels: [ErrorResponse],
  });
}
