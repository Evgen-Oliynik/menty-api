import type { Server } from 'node:http';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  InternalServerErrorException,
  Logger,
  Post,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Type } from 'class-transformer';
import { IsInt, IsString, ValidateNested } from 'class-validator';
import request from 'supertest';
import { ErrorsModule } from './errors.module.js';

class Child {
  @IsInt()
  age!: number;
}

class Input {
  @IsString()
  name!: string;

  @ValidateNested()
  @Type(() => Child)
  child!: Child;
}

@Controller('probe')
class ProbeController {
  @Post()
  create(@Body() input: Input) {
    return { isDto: input instanceof Input };
  }

  @Get('crash')
  crash(): never {
    throw new Error('secret connection string');
  }

  @Get('http-500')
  http500(): never {
    throw new InternalServerErrorException();
  }

  @Get('conflict')
  conflict(): never {
    throw new ConflictException({
      code: 'quiz_incomplete',
      message: 'Quiz is not finished',
      details: { missing: ['q1'] },
    });
  }
}

describe('error responses', () => {
  let app: INestApplication<Server>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ErrorsModule],
      controllers: [ProbeController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('passes a valid body to the handler as its DTO class', async () => {
    await http()
      .post('/probe')
      .send({ name: 'a', child: { age: 1 } })
      .expect(201, { isDto: true });
  });

  it('reports a validation error per field, unknown ones included', async () => {
    await http()
      .post('/probe')
      .send({ name: 1, child: { age: 'x' }, extra: true })
      .expect(400, {
        statusCode: 400,
        code: 'validation_failed',
        message: 'Request validation failed',
        details: {
          fields: {
            extra: ['property extra should not exist'],
            name: ['name must be a string'],
            'child.age': ['age must be an integer number'],
          },
        },
      });
  });

  it('reports malformed JSON as bad_request', async () => {
    const response = await http()
      .post('/probe')
      .type('json')
      .send('{"name":')
      .expect(400);
    expect(response.body).toMatchObject({
      statusCode: 400,
      code: 'bad_request',
    });
  });

  it('reports an oversized body as payload_too_large', async () => {
    const response = await http()
      .post('/probe')
      .send({ name: 'a'.repeat(200_000) })
      .expect(413);
    expect(response.body).toMatchObject({
      statusCode: 413,
      code: 'payload_too_large',
    });
  });

  it('reports an unknown route as not_found', async () => {
    await http().get('/nope').expect(404, {
      statusCode: 404,
      code: 'not_found',
      message: 'Cannot GET /nope',
    });
  });

  it('keeps the code and details an exception carries', async () => {
    await http()
      .get('/probe/conflict')
      .expect(409, {
        statusCode: 409,
        code: 'quiz_incomplete',
        message: 'Quiz is not finished',
        details: { missing: ['q1'] },
      });
  });

  it('hides an unexpected exception and logs it', async () => {
    const logged: unknown[] = [];
    Logger.overrideLogger({
      log: () => {},
      warn: () => {},
      error: (message: unknown) => logged.push(message),
    });

    const response = await http().get('/probe/crash').expect(500);

    expect(response.body).toEqual({
      statusCode: 500,
      code: 'internal_error',
      message: 'Internal server error',
    });
    expect(response.text).not.toMatch(/secret|stack/);
    expect(logged).toHaveLength(1);
    Logger.overrideLogger(false);
  });

  it('uses internal_error for a thrown HTTP 500 too', async () => {
    const response = await http().get('/probe/http-500').expect(500);
    expect(response.body).toMatchObject({ code: 'internal_error' });
  });
});
