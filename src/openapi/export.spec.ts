import { readFileSync } from 'node:fs';
import type { OpenAPIObject } from '@nestjs/swagger';
import { exportOpenApi } from './export.js';

describe('exportOpenApi', () => {
  let text: string;
  let document: OpenAPIObject;

  beforeAll(async () => {
    text = await exportOpenApi();
    document = JSON.parse(text) as OpenAPIObject;
  });

  it('is deterministic', async () => {
    expect(await exportOpenApi()).toBe(text);
  });

  it('matches the committed openapi.json (`pnpm openapi:export`)', () => {
    expect(readFileSync('openapi.json', 'utf8')).toBe(text);
  });

  it('contains /health and the shared ErrorResponse', () => {
    expect(document.paths['/health']?.get?.responses).toMatchObject({
      200: {
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/HealthResponse' },
          },
        },
      },
      default: {
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
          },
        },
      },
    });
    expect(document.components?.schemas?.ErrorResponse).toMatchObject({
      required: ['statusCode', 'code', 'message'],
    });
  });
});
